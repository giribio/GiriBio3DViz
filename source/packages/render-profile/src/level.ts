import type { QualitySettings } from './types';

/**
 * The display quality a person can choose. "auto" is the tier found from the hardware, lowered and raised by the frame governor;
 * the others are fixed and the governor leaves them alone, so the picture does not get softer when a frame is slow.
 */
export type QualityLevel = 'auto' | 'low' | 'medium' | 'high';
export const QUALITY_LEVELS: readonly QualityLevel[] = ['auto', 'low', 'medium', 'high'];

/**
 * Fixed presets. Pixel density is a multiple of the CSS size: low draws one pixel per CSS pixel, medium follows the screen up to 1.5,
 * high follows it up to 2 and is never below 1.5 (so an ordinary screen is drawn smoothed down from a larger image).
 */
export const LEVEL_QUALITY: Record<Exclude<QualityLevel, 'auto'>, QualitySettings> = {
  low: {
    resolutionScale: 1, maxDevicePixelRatio: 1, minPixelRatio: 1, ssao: false, shadows: false, outline: false,
    antialias: 'fxaa', surfaceDetail: 'low', maxFps: 30, atomBudget: 150_000,
  },
  medium: {
    resolutionScale: 1, maxDevicePixelRatio: 1.5, minPixelRatio: 1, ssao: false, shadows: false, outline: true,
    antialias: 'smaa', surfaceDetail: 'medium', maxFps: 60, atomBudget: 800_000,
  },
  high: {
    resolutionScale: 1, maxDevicePixelRatio: 2, minPixelRatio: 1.5, ssao: true, shadows: false, outline: true,
    antialias: 'smaa', surfaceDetail: 'high', maxFps: 60, atomBudget: 2_000_000,
  },
};

export function isQualityLevel(v: unknown): v is QualityLevel {
  return typeof v === 'string' && (QUALITY_LEVELS as readonly string[]).includes(v);
}

/** the settings a level means; "auto" gives back the tier's own settings */
export function qualityForLevel(level: QualityLevel, tier: QualitySettings): QualitySettings {
  return level === 'auto' ? { ...tier } : { ...LEVEL_QUALITY[level] };
}

/**
 * Drawing-buffer pixels per CSS pixel for these settings on a screen with this device pixel ratio.
 * Follows the screen up to the cap (so a 2x laptop screen is drawn at its own sharpness), never below `minPixelRatio`,
 * then scaled by `resolutionScale` (which the governor lowers when frames are slow).
 */
export function effectivePixelRatio(q: QualitySettings, devicePixelRatio: number): number {
  const dpr = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
  const base = Math.max(Math.min(dpr, q.maxDevicePixelRatio), q.minPixelRatio ?? 0);
  return Math.max(0.25, base * q.resolutionScale);
}
