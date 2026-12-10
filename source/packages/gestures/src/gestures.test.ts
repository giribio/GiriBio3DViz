import { describe, expect, it } from 'vitest';
import { GestureEngine, NO_DELTA, type Output } from './engine';
import { describeHand } from './classify';
import { applyDeltas, basis, rotateAbout, type Cam, type V3 } from './camera';
import { frameOf, syntheticHand, type HandSpec } from './synthetic';

const DT = 1000 / 30;
const sum = (outs: Output[]) => outs.reduce((a, o) => ({ yaw: a.yaw + o.deltas.yaw, pitch: a.pitch + o.deltas.pitch, roll: a.roll + o.deltas.roll, zoom: a.zoom * o.deltas.zoom, panX: a.panX + o.deltas.panX, panY: a.panY + o.deltas.panY }), { ...NO_DELTA });
/** run frames: `at(i)` gives the hands for frame i */
function run(e: GestureEngine, n: number, at: (i: number) => HandSpec[], t0 = 0): Output[] {
  return Array.from({ length: n }, (_, i) => e.update(frameOf(t0 + i * DT, at(i))));
}

describe('what a hand is doing', () => {
  it('names the five poses', () => {
    const pose = (spec: HandSpec) => describeHand(syntheticHand(spec), 1).pose;
    expect(pose({ pose: 'pinch', x: 0.5, y: 0.5 })).toBe('pinch');
    expect(pose({ pose: 'fist', x: 0.5, y: 0.5 })).toBe('fist');
    expect(pose({ pose: 'open', x: 0.5, y: 0.5 })).toBe('open');
    expect(pose({ pose: 'peace', x: 0.5, y: 0.5 })).toBe('peace');
    expect(pose({ pose: 'point', x: 0.5, y: 0.5 })).toBe('point');
  });
  it('reads the same at any distance from the camera (sizes are in palms)', () => {
    for (const size of [0.06, 0.12, 0.25]) {
      expect(describeHand(syntheticHand({ pose: 'pinch', x: 0.5, y: 0.5, size }), 1).pose).toBe('pinch');
      expect(describeHand(syntheticHand({ pose: 'fist', x: 0.5, y: 0.5, size }), 1).pose).toBe('fist');
    }
  });
  it('holds a pinch between the enter and leave thresholds, so a hovering hand does not flicker', () => {
    const loose = syntheticHand({ pose: 'pinch', x: 0.5, y: 0.5, gap: 0.4 });
    expect(describeHand(loose, 1, null).pinching).toBe(false); // not enough to start a pinch
    const tight = describeHand(syntheticHand({ pose: 'pinch', x: 0.5, y: 0.5, gap: 0.1 }), 1, null);
    expect(tight.pinching).toBe(true);
    expect(describeHand(loose, 1, tight).pinching).toBe(true); // but enough to keep one
    expect(describeHand(syntheticHand({ pose: 'pinch', x: 0.5, y: 0.5, gap: 0.8 }), 1, tight).pinching).toBe(false);
  });
});

describe('one hand', () => {
  it('pinch and move right (your right) rotates the molecule right; the first frame of a grab never jumps', () => {
    const e = new GestureEngine();
    // the camera image is mirrored: your hand moving right is image x DEcreasing
    const outs = run(e, 20, (i) => [{ pose: 'pinch', x: 0.8 - 0.02 * i, y: 0.5 }]);
    expect(outs[0]!.deltas).toEqual(NO_DELTA);
    const d = sum(outs);
    expect(d.yaw).toBeGreaterThan(1.2); // 0.38 image widths x gain 4 = about 1.5 rad, less a little smoothing lag
    expect(d.yaw).toBeLessThan(1.7);
    expect(Math.abs(d.pitch)).toBeLessThan(0.05);
    expect(outs.every((o) => o.deltas.yaw >= -1e-9)).toBe(true);
    expect(outs[10]!.mode).toBe('rotate');
  });
  it('without the mirror, moving right in the image is moving right', () => {
    const e = new GestureEngine({ mirror: false });
    const d = sum(run(e, 20, (i) => [{ pose: 'pinch', x: 0.2 + 0.02 * i, y: 0.5 }]));
    expect(d.yaw).toBeGreaterThan(1.2);
  });
  it('moving the pinch down turns the front of the molecule down', () => {
    const e = new GestureEngine();
    const d = sum(run(e, 20, (i) => [{ pose: 'pinch', x: 0.5, y: 0.3 + 0.015 * i }]));
    expect(d.pitch).toBeGreaterThan(0.9);
    expect(Math.abs(d.yaw)).toBeLessThan(0.05);
  });
  it('a fist moves the molecule: your right is its right', () => {
    const e = new GestureEngine();
    const outs = run(e, 20, (i) => [{ pose: 'fist', x: 0.8 - 0.02 * i, y: 0.5 }]);
    const d = sum(outs);
    expect(d.panX).toBeGreaterThan(0.35);
    expect(d.yaw).toBe(0);
    expect(outs[10]!.mode).toBe('pan');
    const down = sum(run(new GestureEngine(), 20, (i) => [{ pose: 'fist', x: 0.5, y: 0.3 + 0.015 * i }]));
    expect(down.panY).toBeGreaterThan(0.25);
  });
  it('an open hand does nothing, however it moves', () => {
    const outs = run(new GestureEngine(), 20, (i) => [{ pose: 'open', x: 0.8 - 0.02 * i, y: 0.5 }]);
    expect(sum(outs)).toEqual(NO_DELTA);
    expect(outs[5]!.mode).toBe('idle');
  });
  it('ignores jitter smaller than the dead zone, but slow deliberate drift still counts', () => {
    const jitter = sum(run(new GestureEngine(), 30, (i) => [{ pose: 'pinch', x: 0.5 + (i % 2 ? 0.0004 : -0.0004), y: 0.5 }]));
    expect(Math.abs(jitter.yaw)).toBeLessThan(0.02);
    // 0.0008 per frame is under the per-frame dead zone, yet over 40 frames it is a 0.032 image-width move
    const slow = sum(run(new GestureEngine(), 40, (i) => [{ pose: 'pinch', x: 0.6 - 0.0008 * i, y: 0.5 }]));
    expect(slow.yaw).toBeGreaterThan(0.05);
  });
});

describe('two hands', () => {
  const pair = (gap: number, angle = 0, cx = 0.5): HandSpec[] => [
    { pose: 'pinch', x: cx - (gap / 2) * Math.cos(angle), y: 0.5 - (gap / 2) * Math.sin(angle) },
    { pose: 'pinch', x: cx + (gap / 2) * Math.cos(angle), y: 0.5 + (gap / 2) * Math.sin(angle) },
  ];
  it('spreading both pinches zooms in by the same factor the hands moved apart; bringing them together zooms out', () => {
    const e = new GestureEngine({ mirror: false });
    const out = run(e, 21, (i) => pair(0.3 + (0.3 / 20) * i));
    const z = sum(out).zoom;
    expect(z).toBeGreaterThan(1.8); // 0.3 -> 0.6 is x2, minus smoothing lag
    expect(z).toBeLessThan(2.1);
    const back = sum(run(e, 21, (i) => pair(0.6 - (0.3 / 20) * i), 21 * DT));
    expect(back.zoom).toBeLessThan(0.7); // 0.6 -> 0.3 is x0.5, plus the smoothing lag
  });
  it('twisting the pair clockwise on screen rolls clockwise; hands holding still do nothing', () => {
    const e = new GestureEngine({ mirror: false });
    const d = sum(run(e, 21, (i) => pair(0.4, ((30 * Math.PI) / 180) * (i / 20))));
    expect(d.roll).toBeGreaterThan(0.4);
    expect(d.roll).toBeLessThan(0.6); // 30 degrees = 0.52 rad
    const still = sum(run(new GestureEngine(), 20, () => pair(0.4)));
    expect(Math.abs(still.roll)).toBeLessThan(1e-6);
    expect(Math.abs(Math.log(still.zoom))).toBeLessThan(1e-6);
  });
  it('moving both hands together moves the molecule', () => {
    const d = sum(run(new GestureEngine({ mirror: false }), 21, (i) => pair(0.4, 0, 0.3 + 0.02 * i)));
    expect(d.panX).toBeGreaterThan(0.3);
  });
  it('does not jump when the camera lists the two hands in a different order from frame to frame', () => {
    const e = new GestureEngine({ mirror: false });
    const outs = run(e, 20, (i) => (i % 2 ? pair(0.4).reverse() : pair(0.4)));
    for (const o of outs) { expect(Math.abs(o.deltas.zoom - 1)).toBeLessThan(0.02); expect(Math.abs(o.deltas.roll)).toBeLessThan(0.02); }
  });
});

describe('reset, momentum and losing the hand', () => {
  it('a peace sign held for about a second resets the view once, with progress along the way', () => {
    const e = new GestureEngine();
    const outs = run(e, 50, () => [{ pose: 'peace', x: 0.5, y: 0.5 }]);
    expect(outs.filter((o) => o.reset)).toHaveLength(1);
    const k = outs.findIndex((o) => o.reset);
    expect(k * DT).toBeGreaterThan(850);
    expect(k * DT).toBeLessThan(1100);
    expect(outs[10]!.resetProgress).toBeGreaterThan(0.2);
    expect(outs[10]!.resetProgress).toBeLessThan(0.5);
    // holding on does not reset again; letting go and doing it again does
    const again = run(e, 5, () => [{ pose: 'open', x: 0.5, y: 0.5 }], 50 * DT);
    expect(again.some((o) => o.reset)).toBe(false);
    const second = run(e, 40, () => [{ pose: 'peace', x: 0.5, y: 0.5 }], 55 * DT);
    expect(second.filter((o) => o.reset)).toHaveLength(1);
  });
  it('a peace sign that is dropped early resets nothing', () => {
    const e = new GestureEngine();
    const outs = [...run(e, 15, () => [{ pose: 'peace', x: 0.5, y: 0.5 }]), ...run(e, 15, () => [{ pose: 'open', x: 0.5, y: 0.5 }], 15 * DT), ...run(e, 15, () => [{ pose: 'peace', x: 0.5, y: 0.5 }], 30 * DT)];
    expect(outs.some((o) => o.reset)).toBe(false);
  });
  it('a quick flick keeps the molecule spinning after release, then it slows to a stop; a slow drag does not', () => {
    const e = new GestureEngine({ lockHoldMs: 1e9 }); // (an open hand held still for seconds would lock; that is tested elsewhere)
    run(e, 10, (i) => [{ pose: 'pinch', x: 0.8 - 0.035 * i, y: 0.5 }]);
    const coast = run(e, 120, () => [{ pose: 'open', x: 0.3, y: 0.5 }], 10 * DT);
    expect(coast[0]!.mode).toBe('spin');
    const yaws = coast.filter((o) => o.mode === 'spin').map((o) => o.deltas.yaw);
    expect(yaws.length).toBeGreaterThan(10);
    expect(yaws.every((y) => y > 0)).toBe(true);
    for (let i = 1; i < yaws.length; i++) expect(yaws[i]!).toBeLessThanOrEqual(yaws[i - 1]! + 1e-12); // monotone decay
    expect(coast[coast.length - 1]!.mode).toBe('idle');
    const slow = new GestureEngine();
    run(slow, 10, (i) => [{ pose: 'pinch', x: 0.6 - 0.004 * i, y: 0.5 }]);
    expect(run(slow, 5, () => [{ pose: 'open', x: 0.5, y: 0.5 }], 10 * DT).some((o) => o.mode === 'spin')).toBe(false);
    const off = new GestureEngine({ inertia: false });
    run(off, 10, (i) => [{ pose: 'pinch', x: 0.8 - 0.035 * i, y: 0.5 }]);
    expect(run(off, 5, () => [{ pose: 'open', x: 0.3, y: 0.5 }], 10 * DT).some((o) => o.mode === 'spin')).toBe(false);
  });
  it('grabbing again stops the spin immediately', () => {
    const e = new GestureEngine();
    run(e, 10, (i) => [{ pose: 'pinch', x: 0.8 - 0.035 * i, y: 0.5 }]);
    run(e, 3, () => [{ pose: 'open', x: 0.3, y: 0.5 }], 10 * DT);
    const grab = run(e, 3, () => [{ pose: 'pinch', x: 0.3, y: 0.5 }], 13 * DT);
    expect(grab.every((o) => o.mode === 'rotate')).toBe(true);
  });
  it('a hand that leaves the picture ends the gesture: no drift, no runaway', () => {
    const e = new GestureEngine({ inertia: false });
    run(e, 10, (i) => [{ pose: 'pinch', x: 0.7 - 0.01 * i, y: 0.5 }]);
    const lost = Array.from({ length: 20 }, (_, i) => e.update({ t: (10 + i) * DT, hands: [], aspect: 1 }));
    expect(lost.every((o) => o.deltas.yaw === 0 && o.mode === 'none')).toBe(true);
    // coming back starts fresh: no jump from where the hand used to be
    const back = run(e, 3, () => [{ pose: 'pinch', x: 0.2, y: 0.8 }], 30 * DT);
    expect(sum(back)).toEqual(NO_DELTA);
  });
});

describe('camera math', () => {
  const cam: Cam = { position: [0, 0, 10], target: [0, 0, 0], up: [0, 1, 0] };
  const near = (a: V3, b: V3, eps = 1e-9) => a.every((v, i) => Math.abs(v - b[i]!) < eps);
  const front = (c: Cam): V3 => { const b = basis(c); return [-b.forward[0], -b.forward[1], -b.forward[2]]; };
  const along = (v: V3, axis: V3) => v[0] * axis[0] + v[1] * axis[1] + v[2] * axis[2];
  const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

  it('no change in, no change out', () => {
    const c = applyDeltas(cam, NO_DELTA);
    expect(near(c.position, cam.position) && near(c.target, cam.target) && near(c.up, cam.up)).toBe(true);
  });
  it('yaw right turns the front of the molecule to the right, and keeps the distance and a clean up vector', () => {
    const c = applyDeltas(cam, { ...NO_DELTA, yaw: 0.5 });
    const frontPoint = [0, 0, 1] as V3; // the molecule's near side before the turn
    // the near side after turning the molecule = rotate it by +yaw about the old up: it appears to the right in the NEW view
    const turned = rotateAbout(frontPoint, [0, 1, 0], 0.5);
    expect(along(sub(turned, c.target), basis(c).right)).toBeGreaterThan(0.2);
    expect(Math.hypot(...c.position)).toBeCloseTo(10, 9);
    expect(Math.hypot(...c.up)).toBeCloseTo(1, 9);
    expect(Math.abs(along(c.up, basis(c).forward))).toBeLessThan(1e-9);
  });
  it('pitch down turns the near side of the molecule downward', () => {
    const c = applyDeltas(cam, { ...NO_DELTA, pitch: 0.4 });
    const turned = rotateAbout([0, 0, 1] as V3, [1, 0, 0], 0.4);
    expect(along(sub(turned, c.target), basis(c).up)).toBeLessThan(-0.2);
    expect(Math.hypot(...c.position)).toBeCloseTo(10, 9);
  });
  it('a full turn is a no-op', () => {
    const c = applyDeltas(cam, { ...NO_DELTA, yaw: 2 * Math.PI });
    expect(near(c.position, cam.position, 1e-9)).toBe(true);
  });
  it('roll clockwise puts the top of the molecule on the right', () => {
    const c = applyDeltas(cam, { ...NO_DELTA, roll: 0.5 });
    const top: V3 = [0, 1, 0];
    expect(along(sub(top, c.target), basis(c).right)).toBeGreaterThan(0.3);
    expect(near(c.position, cam.position)).toBe(true);
  });
  it('zoom divides the distance, and the limits hold', () => {
    expect(Math.hypot(...applyDeltas(cam, { ...NO_DELTA, zoom: 2 }).position)).toBeCloseTo(5, 9);
    expect(Math.hypot(...applyDeltas(cam, { ...NO_DELTA, zoom: 0.5 }).position)).toBeCloseTo(20, 9);
    expect(Math.hypot(...applyDeltas(cam, { ...NO_DELTA, zoom: 100 }, { minDistance: 2 }).position)).toBeCloseTo(2, 9);
    expect(Math.hypot(...applyDeltas(cam, { ...NO_DELTA, zoom: 0.01 }, { maxDistance: 40 }).position)).toBeCloseTo(40, 9);
  });
  it('pan right moves the molecule right on screen by the asked fraction of the visible width', () => {
    const c = applyDeltas(cam, { ...NO_DELTA, panX: 0.1 }, { fov: 45, viewAspect: 1.5 });
    const visibleW = 2 * 10 * Math.tan((45 * Math.PI) / 360) * 1.5;
    // the old target (the molecule centre) now sits to the right of the new view centre
    expect(along(sub([0, 0, 0], c.target), basis(c).right)).toBeCloseTo(0.1 * visibleW, 9);
    const down = applyDeltas(cam, { ...NO_DELTA, panY: 0.1 }, { fov: 45 });
    expect(along(sub([0, 0, 0], down.target), basis(down).up)).toBeLessThan(0);
  });
  it('works for a camera that is not looking down an axis', () => {
    const odd: Cam = { position: [3, 4, 5], target: [1, 1, 1], up: [0, 0, 1] };
    const c = applyDeltas(odd, { yaw: 0.3, pitch: -0.2, roll: 0.1, zoom: 1.3, panX: 0.02, panY: -0.02 });
    for (const v of [...c.position, ...c.target, ...c.up]) expect(Number.isFinite(v)).toBe(true);
    expect(Math.hypot(...c.up)).toBeCloseTo(1, 9);
    expect(along(c.up, basis(c).forward)).toBeCloseTo(0, 9);
  });
});
