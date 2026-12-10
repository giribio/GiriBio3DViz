import { describe, expect, it } from 'vitest';
import { effectivePixelRatio, isQualityLevel, LEVEL_QUALITY, qualityForLevel } from './level';
import { TIER_QUALITY } from './tiers';

describe('effectivePixelRatio', () => {
  it('draws a 2x screen at its own sharpness at full resolution (the old "scaled" mode drew it at half)', () => {
    expect(effectivePixelRatio(TIER_QUALITY.T2, 2)).toBe(2);
    expect(effectivePixelRatio(TIER_QUALITY.T2, 1)).toBe(1);
  });
  it('follows the cap and the governor\'s resolution scale', () => {
    expect(effectivePixelRatio(TIER_QUALITY.T1, 3)).toBe(1.5 * 0.75);
    expect(effectivePixelRatio({ ...TIER_QUALITY.T2, resolutionScale: 0.5 }, 2)).toBe(1);
  });
  it('is safe with a bad pixel ratio and never goes to nothing', () => {
    expect(effectivePixelRatio(TIER_QUALITY.T2, Number.NaN)).toBe(1);
    expect(effectivePixelRatio({ ...TIER_QUALITY.T2, resolutionScale: 0 }, 1)).toBe(0.25);
  });
});

describe('quality levels', () => {
  it('rise in sharpness and cost from low to high on the same screen', () => {
    for (const dpr of [1, 1.25, 2]) {
      const [l, m, h] = (['low', 'medium', 'high'] as const).map((k) => effectivePixelRatio(LEVEL_QUALITY[k], dpr));
      expect(l!).toBeLessThanOrEqual(m!);
      expect(m!).toBeLessThanOrEqual(h!);
    }
    expect(effectivePixelRatio(LEVEL_QUALITY.low, 2)).toBe(1);
    expect(effectivePixelRatio(LEVEL_QUALITY.high, 1)).toBe(1.5); // supersampled on an ordinary screen
    expect(effectivePixelRatio(LEVEL_QUALITY.high, 2)).toBe(2);
    expect(LEVEL_QUALITY.low.ssao).toBe(false);
    expect(LEVEL_QUALITY.high.ssao).toBe(true);
    expect(LEVEL_QUALITY.high.surfaceDetail).toBe('high');
  });
  it('"auto" is the tier\'s own settings, as a copy', () => {
    const q = qualityForLevel('auto', TIER_QUALITY.T1);
    expect(q).toEqual(TIER_QUALITY.T1);
    q.ssao = true;
    expect(TIER_QUALITY.T1.ssao).toBe(false);
  });
  it('recognises only the four names', () => {
    expect(['auto', 'low', 'medium', 'high'].every(isQualityLevel)).toBe(true);
    expect(isQualityLevel('ultra')).toBe(false);
    expect(isQualityLevel(null)).toBe(false);
  });
});
