import { describe, expect, it } from 'vitest';
import { cleanFigureOptions, DEFAULT_FIGURE, figureFileName, figureSize } from './figure';

describe('figureSize', () => {
  it('keeps the shape of the view and multiplies it', () => {
    expect(figureSize(800, 500, 2, 8192)).toEqual({ width: 1600, height: 1000, clamped: false });
    expect(figureSize(801, 499, 3, 8192)).toEqual({ width: 2403, height: 1497, clamped: false });
  });
  it('shrinks to what the graphics card allows, keeping the shape, and says so', () => {
    const r = figureSize(2000, 1000, 4, 4096);
    expect(r.clamped).toBe(true);
    expect(r.width).toBe(4096);
    expect(r.height).toBe(2048);
  });
  it('is safe with odd input', () => {
    expect(figureSize(0, 0, 2, 100)).toEqual({ width: 2, height: 2, clamped: false });
    expect(figureSize(100, 100, Number.NaN, 100).width).toBe(100);
    expect(figureSize(100, 100, 99, 10000).width).toBe(400); // at most 4x
  });
});

describe('cleanFigureOptions', () => {
  it('falls back to the defaults for anything invalid', () => {
    expect(cleanFigureOptions(null)).toEqual(DEFAULT_FIGURE);
    expect(cleanFigureOptions({ scale: 7, background: 'red' as never, quality: 'x' as never })).toEqual(DEFAULT_FIGURE);
  });
  it('keeps valid choices', () => {
    expect(cleanFigureOptions({ scale: 4, background: 'transparent', quality: 'best' })).toEqual({ scale: 4, background: 'transparent', quality: 'best' });
  });
});

describe('figureFileName', () => {
  it('names the file with its size and is safe for any id', () => {
    expect(figureFileName('5T35', 3840, 2160, 'scene')).toBe('5T35-figure-3840x2160.png');
    expect(figureFileName('a/b c', 10, 10, 'transparent')).toBe('a_b_c-figure-10x10-transparent.png');
    expect(figureFileName(undefined, 10, 10, 'white')).toBe('GiriBio3DViz-figure-10x10.png');
  });
});
