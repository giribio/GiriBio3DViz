import { describe, expect, it } from 'vitest';
import { GestureEngine, NO_DELTA, type Output } from './engine';
import { describeHand, measure } from './classify';
import { calibrate, MIN_SAMPLES } from './calibrate';
import { frameOf, syntheticHand, type HandSpec } from './synthetic';

const DT = 1000 / 30;
const sumYaw = (outs: Output[]) => outs.reduce((a, o) => a + o.deltas.yaw, 0);
const anyMove = (outs: Output[]) => outs.some((o) => o.deltas.yaw || o.deltas.pitch || o.deltas.roll || o.deltas.zoom !== 1 || o.deltas.panX || o.deltas.panY);
function run(e: GestureEngine, n: number, at: (i: number) => HandSpec[], t0 = 0): Output[] {
  return Array.from({ length: n }, (_, i) => e.update(frameOf(t0 + i * DT, at(i))));
}
const still = (pose: HandSpec['pose'], x = 0.5): HandSpec[] => [{ pose, x, y: 0.5 }];

describe('lock, point and tap', () => {
  it('an open hand held still for 1.5 s locks; gestures then do nothing; the same hold unlocks', () => {
    const e = new GestureEngine();
    const a = run(e, 60, () => still('open'));
    expect(a[a.length - 1]!.locked).toBe(true);
    expect(a[10]!.lockProgress).toBeGreaterThan(0);
    const b = run(e, 40, (i) => still('pinch', 0.3 + i * 0.01), 3000);
    expect(b.every((o) => o.mode === 'locked')).toBe(true);
    expect(anyMove(b)).toBe(false);
    // a hand that wanders while open neither locks nor unlocks
    const c = run(e, 60, (i) => still('open', 0.3 + i * 0.008), 5000);
    expect(c[c.length - 1]!.locked).toBe(true);
    // let go, then hold still again: unlocks
    run(e, 5, () => still('fist'), 7000);
    const d = run(e, 60, () => still('open'), 7300);
    expect(d[d.length - 1]!.locked).toBe(false);
  });

  it('a short hold does not lock, and one hold toggles only once while the hand stays', () => {
    const e = new GestureEngine();
    expect(run(e, 20, () => still('open')).some((o) => o.locked)).toBe(false);
    const f = run(e, 150, () => still('open'), 2000);
    expect(f.filter((o, i) => i > 0 && o.locked !== f[i - 1]!.locked).length).toBe(1);
  });

  it('a locked hand that leaves the picture stays locked', () => {
    const e = new GestureEngine();
    run(e, 60, () => still('open'));
    const gone = run(e, 30, () => [], 4000);
    expect(gone[gone.length - 1]!.locked).toBe(true);
  });

  it('pointing gives a pointer at the index fingertip, mirrored like the picture', () => {
    const e = new GestureEngine();
    const o = run(e, 10, () => [{ pose: 'point', x: 0.3, y: 0.5 }]).pop()!;
    expect(o.mode).toBe('point');
    expect(o.pointer).not.toBeNull();
    expect(o.pointer!.x).toBeGreaterThan(0.6); // a hand on the left of the picture is on the right of a mirror
    expect(o.pointer!.y).toBeLessThan(0.5); // the fingertip is above the palm
    expect(o.deltas).toEqual(NO_DELTA);
    const m = new GestureEngine({ mirror: false });
    expect(run(m, 10, () => [{ pose: 'point', x: 0.3, y: 0.5 }]).pop()!.pointer!.x).toBeLessThan(0.4);
  });

  it('a quick pinch that barely moves is a tap; a long one or one that drags is not', () => {
    const taps = (outs: Output[]) => outs.filter((o) => o.tap);
    const e1 = new GestureEngine();
    const quick = [...run(e1, 10, () => still('point')), ...run(e1, 6, () => still('pinch'), 400), ...run(e1, 5, () => still('point'), 600)];
    expect(taps(quick)).toHaveLength(1);
    expect(Math.abs(sumYaw(quick))).toBeLessThan(1e-3);
    const e2 = new GestureEngine();
    const slow = [...run(e2, 10, () => still('point')), ...run(e2, 20, () => still('pinch'), 400), ...run(e2, 5, () => still('point'), 1100)];
    expect(taps(slow)).toHaveLength(0);
    const e3 = new GestureEngine();
    const dragged = [...run(e3, 10, () => still('point')), ...run(e3, 8, (i) => still('pinch', 0.5 + i * 0.03), 400), ...run(e3, 5, () => still('point', 0.74), 700)];
    expect(taps(dragged)).toHaveLength(0);
  });

  it('two-hand pinches never produce a tap', () => {
    const e = new GestureEngine();
    const two: HandSpec[] = [{ pose: 'pinch', x: 0.3, y: 0.5 }, { pose: 'pinch', x: 0.7, y: 0.5 }];
    const outs = [...run(e, 6, () => two), ...run(e, 5, () => still('point'), 300)];
    expect(outs.some((o) => o.tap)).toBe(false);
  });
});

describe('fitting to a hand', () => {
  const sample = (pose: HandSpec['pose'], n = 12, size = 0.12) => Array.from({ length: n }, () => measure(syntheticHand({ pose, x: 0.5, y: 0.5, size }), 1));
  it('places thresholds between what each pose looked like, and the fitted classifier still names the poses', () => {
    const r = calibrate({ pinch: sample('pinch'), fist: sample('fist'), open: sample('open') });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const t = r.thresholds;
    expect(t.pinchEnter).toBeLessThan(t.pinchLeave);
    expect(t.extendLeave).toBeLessThan(t.extendEnter);
    for (const pose of ['pinch', 'fist', 'open'] as const) expect(describeHand(syntheticHand({ pose, x: 0.5, y: 0.5 }), 1, null, t).pose).toBe(pose);
  });
  it('adapts to a hand that pinches loosely', () => {
    const loose = Array.from({ length: 12 }, () => measure(syntheticHand({ pose: 'pinch', x: 0.5, y: 0.5, gap: 0.25 }), 1));
    const r = calibrate({ pinch: loose, fist: sample('fist'), open: sample('open') });
    expect(r.ok).toBe(true);
    if (r.ok) expect(describeHand(syntheticHand({ pose: 'pinch', x: 0.5, y: 0.5, gap: 0.25 }), 1, null, r.thresholds).pose).toBe('pinch');
  });
  it('refuses, with a reason, when too little was seen or two poses looked alike', () => {
    expect(calibrate({ pinch: sample('pinch', MIN_SAMPLES - 1), fist: sample('fist'), open: sample('open') }).ok).toBe(false);
    const same = calibrate({ pinch: sample('pinch'), fist: sample('open'), open: sample('open') });
    expect(same.ok).toBe(false);
    if (!same.ok) expect(same.reason).toMatch(/fist/i);
    expect(calibrate({ pinch: sample('open'), fist: sample('fist'), open: sample('open') }).ok).toBe(false);
  });
});
