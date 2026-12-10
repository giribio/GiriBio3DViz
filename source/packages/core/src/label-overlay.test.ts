import { describe, expect, it } from 'vitest';
import { placeLabels } from './label-overlay';

describe('placeLabels', () => {
  it('shows labels in order and hides one that would overlap a label already shown', () => {
    const r = (x: number, y: number) => ({ x, y, w: 40, h: 16 });
    expect(placeLabels([r(0, 0), r(10, 5), r(100, 0), r(0, 40)])).toEqual([true, false, true, true]);
  });
  it('keeps a small gap between labels', () => {
    expect(placeLabels([{ x: 0, y: 0, w: 40, h: 16 }, { x: 41, y: 0, w: 40, h: 16 }])).toEqual([true, false]);
    expect(placeLabels([{ x: 0, y: 0, w: 40, h: 16 }, { x: 45, y: 0, w: 40, h: 16 }])).toEqual([true, true]);
  });
  it('never shows a label that is off screen or behind the camera', () => {
    expect(placeLabels([null, { x: 0, y: 0, w: 10, h: 10 }])).toEqual([false, true]);
  });
});
