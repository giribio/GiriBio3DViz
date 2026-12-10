/**
 * The guided first run for hand gestures: one gesture at a time, and each step finishes only when the person has actually
 * done it (held for a moment), so they learn by doing. Pure logic, no DOM: the card shows `current()`.
 */
import type { Output } from '@vizu/gestures';

export interface TourStep {
  id: 'show' | 'rotate' | 'pan' | 'zoom' | 'point' | 'pick' | 'reset' | 'lock' | 'unlock';
  title: string;
  /** what to do, in one short sentence */
  say: string;
  /** a little more, shown when the card is expanded */
  more: string;
  /** milliseconds of the gesture needed (added up, so a wobble does not undo progress) */
  holdMs: number;
  /** true on the frames where the person is doing this step's gesture */
  doing: (o: Output, s: TourState) => boolean;
}

/** what the steps may look at besides the current frame */
export interface TourState { pointedAt: number; t: number }

export const TOUR_STEPS: TourStep[] = [
  { id: 'show', title: 'Show your hand', say: 'Hold one hand up so the camera can see it.', more: 'About an arm\'s length from the camera, whole hand in the picture, plain background and good light.', holdMs: 700, doing: (o) => o.mode !== 'none' },
  { id: 'rotate', title: 'Rotate', say: 'Pinch thumb and index finger together, then move your hand.', more: 'The molecule turns with your hand. Let go while moving fast and it keeps spinning for a moment.', holdMs: 600, doing: (o) => o.mode === 'rotate' },
  { id: 'pan', title: 'Move', say: 'Make a fist and move it.', more: 'The molecule slides with your fist. Open your hand to let go.', holdMs: 600, doing: (o) => o.mode === 'pan' },
  { id: 'zoom', title: 'Zoom and roll', say: 'Pinch with both hands, then move them apart or together.', more: 'Apart zooms in, together zooms out. Twisting your hands like a steering wheel rolls the molecule.', holdMs: 600, doing: (o) => o.mode === 'zoom' },
  { id: 'point', title: 'Point', say: 'Point with just your index finger at the molecule.', more: 'The atom or residue under your fingertip is highlighted and named.', holdMs: 700, doing: (o) => o.mode === 'point' },
  { id: 'pick', title: 'Pick', say: 'While pointing, pinch quickly to select what you point at.', more: 'A quick pinch only counts as a pick right after pointing, so a stray pinch while rotating selects nothing.', holdMs: 0, doing: (o, s) => !!o.tap && s.t - s.pointedAt < 1500 },
  { id: 'reset', title: 'Reset the view', say: 'Hold a peace sign (index and middle finger up) for about a second.', more: 'This puts the molecule back in the middle, fitted to the window.', holdMs: 0, doing: (o) => o.reset },
  { id: 'lock', title: 'Lock', say: 'Hold your open hand still for a second and a half.', more: 'While locked, nothing you do with your hands moves the molecule, so you can wave at a colleague.', holdMs: 0, doing: (o) => o.locked },
  { id: 'unlock', title: 'Unlock', say: 'Hold your open hand still again to unlock.', more: 'Same movement as before. You are done after this.', holdMs: 0, doing: (o) => !o.locked },
];

export class Tour {
  private i = 0;
  private held = 0;
  private lastT: number | null = null;
  private pointedAt = -1e9;
  finished = false;
  constructor(private readonly steps: TourStep[] = TOUR_STEPS) {}

  get index() { return this.i; }
  get total() { return this.steps.length; }
  current(): TourStep | null { return this.finished ? null : this.steps[this.i] ?? null; }
  /** 0..1 of the current step */
  get progress() { const s = this.current(); return !s ? 1 : s.holdMs ? Math.min(1, this.held / s.holdMs) : 0; }

  /** feed one engine result; returns true when the step just changed (or the tour finished) */
  update(out: Output, t: number): boolean {
    const s = this.current();
    if (!s) return false;
    if (out.mode === 'point') this.pointedAt = t;
    const dt = this.lastT === null ? 0 : Math.min(100, Math.max(0, t - this.lastT));
    this.lastT = t;
    // "unlock" follows the "lock" step, so it only starts counting once the engine really is locked and then released
    const doing = s.doing(out, { pointedAt: this.pointedAt, t });
    if (!doing) return false;
    this.held += dt;
    if (s.holdMs && this.held < s.holdMs) return false;
    return this.next();
  }
  next(): boolean {
    if (this.finished) return false;
    this.i++; this.held = 0;
    if (this.i >= this.steps.length) this.finished = true;
    return true;
  }
  skipTo(i: number) { this.i = Math.max(0, Math.min(this.steps.length, i)); this.held = 0; this.finished = this.i >= this.steps.length; }
  restart() { this.i = 0; this.held = 0; this.lastT = null; this.finished = false; }
}
