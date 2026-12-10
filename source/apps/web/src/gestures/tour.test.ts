import { describe, expect, it } from 'vitest';
import { GestureEngine } from '@vizu/gestures';
import { frameOf, type HandSpec } from '../../../../packages/gestures/src/synthetic';
import { Tour } from './tour';

/** run hand-spec frames through a real engine and the tour, ~30 frames per second */
function run(tour: Tour, engine: GestureEngine, frames: HandSpec[][], t0: number): number {
  frames.forEach((hands, i) => tour.update(engine.update(frameOf(t0 + i * 33, hands, 4 / 3)), t0 + i * 33));
  return t0 + frames.length * 33;
}
const hold = (n: number, h: HandSpec[]) => Array.from({ length: n }, () => h);
const sweep = (n: number, mk: (x: number) => HandSpec[]) => Array.from({ length: n }, (_, i) => mk(0.4 + (0.2 * (i + 1)) / n));
const ids = (t: Tour) => t.current()?.id ?? 'done';

describe('guided first run', () => {
  it('starts at "show your hand" and does not advance on an empty picture or a brief glimpse', () => {
    const tour = new Tour(), engine = new GestureEngine({ inertia: false });
    let t = run(tour, engine, hold(30, []), 0);
    expect(ids(tour)).toBe('show');
    t = run(tour, engine, hold(5, [{ pose: 'open', x: 0.5, y: 0.5 }]), t);
    expect(ids(tour)).toBe('show');
  });

  it('moves on only when the person really does each gesture, in order, and finishes', () => {
    const tour = new Tour(), engine = new GestureEngine({ inertia: false });
    let t = run(tour, engine, hold(30, [{ pose: 'open', x: 0.5, y: 0.5 }]), 0);
    expect(ids(tour)).toBe('rotate');
    const pinch = (x: number): HandSpec[] => [{ pose: 'pinch', x, y: 0.5 }];
    t = run(tour, engine, [...hold(8, pinch(0.4)), ...sweep(30, pinch)], t);
    expect(ids(tour)).toBe('pan');
    t = run(tour, engine, hold(30, [{ pose: 'fist', x: 0.5, y: 0.5 }]), t);
    // a fist held still does not move anything, but the pose alone is what the step asks for
    expect(['pan', 'zoom']).toContain(ids(tour));
    t = run(tour, engine, sweep(30, (x) => [{ pose: 'fist', x, y: 0.5 }]), t);
    expect(ids(tour)).toBe('zoom');
    const two = (gap: number): HandSpec[] => [{ pose: 'pinch', x: 0.5 - gap / 2, y: 0.5 }, { pose: 'pinch', x: 0.5 + gap / 2, y: 0.5 }];
    t = run(tour, engine, [...hold(8, two(0.25)), ...Array.from({ length: 30 }, (_, i) => two(0.25 + (0.3 * (i + 1)) / 30))], t);
    expect(ids(tour)).toBe('point');
    const at = (pose: HandSpec['pose']): HandSpec[] => [{ pose, x: 0.5, y: 0.5 }];
    t = run(tour, engine, hold(30, at('point')), t);
    expect(ids(tour)).toBe('pick');
    t = run(tour, engine, [...hold(6, at('pinch')), ...hold(5, at('point'))], t);
    expect(ids(tour)).toBe('reset');
    t = run(tour, engine, [[], ...hold(45, at('peace'))], t);
    expect(ids(tour)).toBe('lock');
    t = run(tour, engine, hold(60, at('open')), t);
    expect(ids(tour)).toBe('unlock');
    run(tour, engine, [...hold(5, at('fist')), ...hold(60, at('open'))], t);
    expect(tour.finished).toBe(true);
    expect(tour.current()).toBeNull();
  });

  it('a pinch that was not preceded by pointing does not count as "pick"', () => {
    const tour = new Tour(), engine = new GestureEngine({ inertia: false });
    tour.skipTo(5);
    expect(ids(tour)).toBe('pick');
    run(tour, engine, [...hold(6, [{ pose: 'pinch', x: 0.5, y: 0.5 }]), ...hold(5, [{ pose: 'open', x: 0.5, y: 0.5 }])], 0);
    expect(ids(tour)).toBe('pick');
  });

  it('can skip a step, and restart', () => {
    const tour = new Tour();
    tour.next();
    expect(ids(tour)).toBe('rotate');
    tour.restart();
    expect(ids(tour)).toBe('show');
    expect(tour.total).toBeGreaterThanOrEqual(8);
  });
});
