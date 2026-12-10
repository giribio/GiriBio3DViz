/**
 * Turns a stream of hand landmarks into camera changes.
 *
 *   one hand, pinch and move     rotate the molecule (like grabbing it)
 *   release a fast pinch         it keeps spinning, then slows (optional)
 *   one hand, fist and move      move the molecule
 *   two hands, both pinching     spread / bring together: zoom; twist: roll; move both: move
 *   peace sign held ~1 s         reset the view
 *   open hand                    let go: nothing moves
 *
 * Output deltas are for ONE frame, in the person's own frame of reference (hand moves right = molecule goes right), so the
 * camera layer only has to apply them. The engine never touches the DOM or the camera.
 */
import { describeHand, DEFAULT_THRESHOLDS, type HandState, type Pose, type Thresholds } from './classify';
import { OneEuro2 } from './filter';
import type { Frame } from './landmarks';

export interface Settings {
  /** radians of rotation per image-width of hand travel */
  rotateGain: number;
  /** fractions of the visible width the molecule moves per image-width of hand travel */
  panGain: number;
  /** zoom exponent: 1 = the molecule scales as the hands' distance does */
  zoomGain: number;
  /** selfie view: the camera image is mirrored, so moving your hand right is moving it right on screen */
  mirror: boolean;
  /** smallest hand movement (image widths per frame) that counts; slower drift is accumulated, not lost */
  deadzone: number;
  inertia: boolean;
  resetHoldMs: number;
  /** an open hand held still this long locks (or unlocks) tracking */
  lockHoldMs: number;
  /** a pinch shorter than this, that barely moved, is a tap */
  tapMs: number;
  /** a hand not seen for this long ends the gesture */
  lostMs: number;
}

export const DEFAULT_SETTINGS: Settings = { rotateGain: 4, panGain: 1.2, zoomGain: 1, mirror: true, deadzone: 0.0015, inertia: true, resetHoldMs: 900, lockHoldMs: 1500, tapMs: 350, lostMs: 250 };

export interface Deltas {
  /** + : the front of the molecule turns to the right */
  yaw: number;
  /** + : the front of the molecule turns down */
  pitch: number;
  /** + : clockwise on screen */
  roll: number;
  /** > 1 closer, < 1 farther, 1 no change */
  zoom: number;
  /** + : the molecule moves right (fraction of the visible width) */
  panX: number;
  /** + : the molecule moves down */
  panY: number;
}

export const NO_DELTA: Deltas = { yaw: 0, pitch: 0, roll: 0, zoom: 1, panX: 0, panY: 0 };

export type Mode = 'none' | 'idle' | 'rotate' | 'pan' | 'zoom' | 'spin' | 'reset' | 'point' | 'locked';

export interface Output {
  mode: Mode;
  deltas: Deltas;
  /** true on the one frame where the reset gesture completes */
  reset: boolean;
  /** 0..1 while the peace sign is being held */
  resetProgress: number;
  hands: number;
  poses: Pose[];
  /** tracking is locked: an open hand was held still. Nothing moves until it is held still again */
  locked: boolean;
  /** 0..1 while the open hand is being held to lock or unlock */
  lockProgress: number;
  /** where the hand is, as fractions of the camera picture (already mirrored if mirroring is on); null with no hand */
  cursor: { x: number; y: number } | null;
  /** index fingertip position while pointing */
  pointer: { x: number; y: number } | null;
  /** a short pinch that barely moved just ended here: a click */
  tap: { x: number; y: number } | null;
}

interface Slot { state: HandState; filter: OneEuro2; pos: [number, number]; last: [number, number]; prevPose: Pose | null }

export class GestureEngine {
  settings: Settings;
  private th: Thresholds;
  private slots: Slot[] = [];
  private lastT: number | null = null;
  private lastSeenT = 0;
  private two: { d: number; ang: number; mid: [number, number] } | null = null;
  private vel = { yaw: 0, pitch: 0 };
  private spin: { yaw: number; pitch: number } | null = null;
  private resetHeldMs = 0;
  private resetLatched = false;
  private lastMode: Mode = 'none';
  private locked = false;
  private palmHeldMs = 0;
  private palmLatched = false;
  private palmAt: [number, number] | null = null;
  private pinchInfo: { t: number; start: [number, number]; img: { x: number; y: number }; travel: number } | null = null;
  private pointFilter = new OneEuro2();
  private cursorNow: Output['cursor'] = null;
  private pointerNow: Output['pointer'] = null;
  private tapNow: Output['tap'] = null;

  get thresholds(): Thresholds { return this.th; }
  setThresholds(t: Thresholds) { this.th = t; this.slots = []; }
  get isLocked() { return this.locked; }
  setLocked(v: boolean) { this.locked = v; this.spin = null; }

  constructor(settings: Partial<Settings> = {}, thresholds: Thresholds = DEFAULT_THRESHOLDS) {
    this.settings = { ...DEFAULT_SETTINGS, ...settings };
    this.th = thresholds;
  }

  reset() {
    this.slots = []; this.lastT = null; this.two = null; this.vel = { yaw: 0, pitch: 0 }; this.spin = null; this.resetHeldMs = 0; this.resetLatched = false; this.lastMode = 'none';
    this.palmHeldMs = 0; this.palmLatched = false; this.palmAt = null; this.pinchInfo = null; this.cursorNow = null; this.pointerNow = null; this.tapNow = null;
  }

  update(frame: Frame): Output {
    const s = this.settings;
    const dt = this.lastT === null ? 1 / 30 : Math.min(0.25, Math.max(1 / 240, (frame.t - this.lastT) / 1000));
    this.lastT = frame.t;
    this.taken.clear();
    this.tapNow = null; this.pointerNow = null;
    const out = (mode: Mode, deltas: Partial<Deltas> = {}, extra: Partial<Output> = {}): Output => {
      this.lastMode = mode;
      return { mode, deltas: { ...NO_DELTA, ...deltas }, reset: false, resetProgress: 0, hands: this.slots.length, poses: this.slots.map((x) => x.state.pose), locked: this.locked, lockProgress: 0, cursor: this.cursorNow, pointer: this.pointerNow, tap: this.tapNow, ...extra };
    };

    // ---- 1. match this frame's hands to the ones we were following
    const seen = frame.hands.map((h) => {
      const prev = this.matchPrev(h, frame.aspect);
      const state = describeHand(h, frame.aspect, prev?.state ?? null, this.th);
      const raw: [number, number] = [s.mirror ? 1 - state.anchor.x : state.anchor.x, state.anchor.y / frame.aspect];
      return { state, raw, prev };
    });
    if (!seen.length) {
      if (this.lastMode === 'rotate') this.endGrab(); // the hand left the picture mid-grab: keep spinning if it was moving fast
      if (frame.t - this.lastSeenT > s.lostMs) { this.endGrab(); this.slots = []; }
      this.resetHeldMs = 0; this.resetLatched = false; this.palmHeldMs = 0; this.palmLatched = false; this.palmAt = null; this.cursorNow = null; this.pinchInfo = null;
      if (this.spin && !this.locked) return this.spinStep(dt, out);
      return out('none');
    }
    this.lastSeenT = frame.t;
    const next: Slot[] = [];
    for (const x of seen) {
      const slot = x.prev ?? { state: x.state, filter: new OneEuro2(), pos: x.raw, last: x.raw, prevPose: null };
      slot.state = x.state;
      // the tracked point jumps from the palm to the pinch point (and back) when a pinch starts or ends: start the filter afresh
      // there, so the jump is neither smoothed into a drift (a rotation) nor counted as movement (a tap that "moved")
      const anchorSwitch = slot.prevPose !== null && (slot.prevPose === 'pinch') !== (x.state.pose === 'pinch');
      if (slot.prevPose === null || anchorSwitch) { slot.filter = new OneEuro2(); slot.filter.filter(x.raw[0], x.raw[1], dt); slot.pos = x.raw; slot.last = x.raw; }
      else slot.pos = slot.filter.filter(x.raw[0], x.raw[1], dt);
      next.push(slot);
    }
    // left-to-right order, whatever order the camera lists them in: the line between two hands then always points one way
    this.slots = next.slice(0, 2).sort((p, q) => p.pos[0] - q.pos[0]);
    const slots = this.slots;
    const pinching = slots.filter((x) => x.state.pose === 'pinch');

    // where the hand is (for the on-screen ring) and where the fingertip points
    const first = slots[0]!;
    const toImg = (p: { x: number; y: number }) => ({ x: s.mirror ? 1 - p.x : p.x, y: p.y });
    const centre = slots.length === 2 ? { x: (first.pos[0] + slots[1]!.pos[0]) / 2, y: ((first.pos[1] + slots[1]!.pos[1]) / 2) * frame.aspect } : { x: first.pos[0], y: first.pos[1] * frame.aspect };
    this.cursorNow = { x: centre.x, y: centre.y };
    if (slots.length === 1 && first.state.pose === 'point') {
      const t = toImg(first.state.tip);
      const [fx, fy] = first.prevPose === 'point' ? this.pointFilter.filter(t.x, t.y, dt) : (this.pointFilter = new OneEuro2(), this.pointFilter.filter(t.x, t.y, dt), [t.x, t.y]);
      this.pointerNow = { x: fx, y: fy };
      this.cursorNow = { x: fx, y: fy };
    }

    // ---- 1b. an open hand held still: lock / unlock
    const palmOnly = slots.length === 1 && first.state.pose === 'open';
    if (palmOnly) {
      if (!this.palmAt || Math.hypot(first.pos[0] - this.palmAt[0], first.pos[1] - this.palmAt[1]) > 0.04) { this.palmAt = [...first.pos]; this.palmHeldMs = 0; this.palmLatched = false; }
      else this.palmHeldMs += dt * 1000;
      if (!this.palmLatched && this.palmHeldMs >= s.lockHoldMs) { this.locked = !this.locked; this.palmLatched = true; this.spin = null; this.vel = { yaw: 0, pitch: 0 }; this.two = null; this.pinchInfo = null; }
    } else { this.palmHeldMs = 0; this.palmLatched = false; this.palmAt = null; }
    const lockProgress = palmOnly && !this.palmLatched ? Math.min(1, this.palmHeldMs / s.lockHoldMs) : 0;
    if (this.locked) {
      for (const x of slots) x.prevPose = x.state.pose;
      return out('locked', {}, { lockProgress, pointer: null });
    }

    // ---- 2. the peace sign: hold to reset
    const peace = slots.some((x) => x.state.pose === 'peace') && !pinching.length;
    let resetNow = false;
    if (peace) {
      this.resetHeldMs += dt * 1000;
      if (!this.resetLatched && this.resetHeldMs >= s.resetHoldMs) { resetNow = true; this.resetLatched = true; this.spin = null; }
    } else { this.resetHeldMs = 0; this.resetLatched = false; }
    const resetProgress = peace ? Math.min(1, this.resetHeldMs / s.resetHoldMs) : 0;

    const finish = (o: Output): Output => { for (const x of slots) { x.prevPose = x.state.pose; } return { ...o, reset: resetNow, resetProgress, lockProgress, tap: this.tapNow }; };

    // ---- 3. two hands pinching: zoom, roll, move
    if (slots.length === 2 && pinching.length === 2) {
      this.cancelSpin();
      this.pinchInfo = null;
      const [a, b] = slots as [Slot, Slot];
      const d = Math.max(1e-4, Math.hypot(a.pos[0] - b.pos[0], a.pos[1] - b.pos[1]));
      const ang = Math.atan2(b.pos[1] - a.pos[1], b.pos[0] - a.pos[0]);
      const m: [number, number] = [(a.pos[0] + b.pos[0]) / 2, (a.pos[1] + b.pos[1]) / 2];
      const both = a.prevPose === 'pinch' && b.prevPose === 'pinch' && this.two;
      let res: Output;
      if (!both) { this.two = { d, ang, mid: m }; res = out('zoom'); }
      else {
        const t = this.two!;
        // the line between the hands is ordered by x so swapping which hand is "first" does not flip the angle
        let dAng = ang - t.ang;
        if (Math.abs(ang) > Math.PI / 2 && Math.abs(t.ang) > Math.PI / 2) dAng = ((dAng + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
        dAng = Math.atan2(Math.sin(dAng), Math.cos(dAng));
        const zoom = Math.pow(d / t.d, s.zoomGain);
        const dm: [number, number] = [m[0] - t.mid[0], m[1] - t.mid[1]];
        this.two = { d, ang, mid: m };
        res = out('zoom', { zoom, roll: dAng, panX: dm[0] * s.panGain, panY: dm[1] * s.panGain });
      }
      for (const x of slots) x.last = x.pos;
      this.vel = { yaw: 0, pitch: 0 };
      return finish(res);
    }
    this.two = null;

    // ---- 4. one hand pinching: rotate
    if (pinching.length === 1) {
      const x = pinching[0]!;
      this.cancelSpin();
      if (x.prevPose !== 'pinch') { x.last = x.pos; this.vel = { yaw: 0, pitch: 0 }; this.pinchInfo = { t: frame.t, start: [...x.pos], img: toImg(x.state.anchor), travel: 0 }; return finish(out('rotate')); }
      if (this.pinchInfo) this.pinchInfo.travel = Math.max(this.pinchInfo.travel, Math.hypot(x.pos[0] - this.pinchInfo.start[0], x.pos[1] - this.pinchInfo.start[1]));
      const dx = x.pos[0] - x.last[0], dy = x.pos[1] - x.last[1];
      if (Math.hypot(dx, dy) < s.deadzone) return finish(out('rotate'));
      x.last = x.pos;
      const yaw = dx * s.rotateGain, pitch = dy * s.rotateGain;
      this.vel = { yaw: 0.6 * this.vel.yaw + 0.4 * (yaw / dt), pitch: 0.6 * this.vel.pitch + 0.4 * (pitch / dt) };
      return finish(out('rotate', { yaw, pitch }));
    }

    // a pinch ended: a short one that barely moved is a tap, otherwise a rotate that may keep spinning
    if (this.pinchInfo) {
      const pi = this.pinchInfo; this.pinchInfo = null;
      if (frame.t - pi.t <= s.tapMs && pi.travel < 0.03) { this.tapNow = pi.img; this.vel = { yaw: 0, pitch: 0 }; this.spin = null; }
    }
    if (this.lastMode === 'rotate') this.endGrab();

    // ---- 5. one fist: move
    const fists = slots.filter((x) => x.state.pose === 'fist');
    if (fists.length === 1 && slots.length === 1) {
      const x = fists[0]!;
      this.cancelSpin();
      if (x.prevPose !== 'fist') { x.last = x.pos; return finish(out('pan')); }
      const dx = x.pos[0] - x.last[0], dy = x.pos[1] - x.last[1];
      if (Math.hypot(dx, dy) < s.deadzone) return finish(out('pan'));
      x.last = x.pos;
      return finish(out('pan', { panX: dx * s.panGain, panY: dy * s.panGain }));
    }

    // ---- 6. anything else: coast if spinning, otherwise idle
    if (this.spin && !peace) { const r = this.spinStep(dt, out); return finish(r); }
    return finish(out(peace ? 'reset' : this.pointerNow ? 'point' : 'idle'));
  }

  // ---- helpers
  private matchPrev(h: Frame['hands'][number], aspect: number): Slot | null {
    // nearest followed hand (by anchor) that no earlier hand of this frame has taken
    const probe = describeHand(h, aspect, null, this.th).anchor;
    const m = this.settings.mirror;
    const p: [number, number] = [m ? 1 - probe.x : probe.x, probe.y / aspect];
    let best: Slot | null = null, bd = 0.3;
    for (const s of this.slots) {
      const d = Math.hypot(s.pos[0] - p[0], s.pos[1] - p[1]);
      if (d < bd && !this.taken.has(s)) { best = s; bd = d; }
    }
    if (best) this.taken.add(best);
    return best;
  }
  private taken = new Set<Slot>();

  private endGrab() {
    if (this.settings.inertia && Math.hypot(this.vel.yaw, this.vel.pitch) > 0.6) this.spin = { ...this.vel };
    this.vel = { yaw: 0, pitch: 0 };
  }
  private cancelSpin() { this.spin = null; }
  private spinStep(dt: number, out: (m: Mode, d?: Partial<Deltas>, e?: Partial<Output>) => Output): Output {
    const sp = this.spin!;
    const decay = Math.exp(-dt * 3);
    sp.yaw *= decay; sp.pitch *= decay;
    if (Math.hypot(sp.yaw, sp.pitch) < 0.05) { this.spin = null; return out('idle'); }
    return out('spin', { yaw: sp.yaw * dt, pitch: sp.pitch * dt });
  }
}
