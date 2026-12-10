/** Figure export: the size a picture will have, and the options a person can choose. Pure, so it can be tested without a GPU. */

export type FigureBackground = 'scene' | 'transparent' | 'white';
/** how much extra work is spent on soft shadows and edges: "standard" is what is on screen, "best" takes a few seconds */
export type FigureQuality = 'standard' | 'high' | 'best';

export interface FigureOptions {
  /** multiple of the 3D view's size in pixels (1 to 4) */
  scale: number;
  background: FigureBackground;
  quality: FigureQuality;
}

export const DEFAULT_FIGURE: FigureOptions = { scale: 2, background: 'scene', quality: 'high' };

export const FIGURE_SCALES = [1, 2, 3, 4] as const;

/** extra lighting passes asked of the renderer for each quality (0 to 5 in Mol*) */
export const QUALITY_PASSES: Record<FigureQuality, number> = { standard: 0, high: 2, best: 4 };

/**
 * The size of the picture: the view's own shape (so nothing is cropped or stretched) times `scale`, shrunk to fit `maxSide`
 * when the graphics card cannot make it that large. `clamped` says the size asked for was not possible.
 */
export function figureSize(viewW: number, viewH: number, scale: number, maxSide: number): { width: number; height: number; clamped: boolean } {
  const w0 = Math.max(1, Math.round(viewW));
  const h0 = Math.max(1, Math.round(viewH));
  const s = Math.min(4, Math.max(1, Number.isFinite(scale) ? scale : 1));
  let width = Math.round(w0 * s);
  let height = Math.round(h0 * s);
  const side = Math.max(1, Math.floor(maxSide));
  const big = Math.max(width, height);
  if (big <= side) return { width, height, clamped: false };
  const k = side / big;
  width = Math.max(1, Math.floor(width * k));
  height = Math.max(1, Math.floor(height * k));
  return { width, height, clamped: true };
}

/** coerces anything (a saved setting, a typed phrase) to valid options */
export function cleanFigureOptions(o: Partial<FigureOptions> | null | undefined): FigureOptions {
  const scale = FIGURE_SCALES.includes(o?.scale as 1) ? (o!.scale as number) : DEFAULT_FIGURE.scale;
  const background: FigureBackground = o?.background === 'transparent' || o?.background === 'white' || o?.background === 'scene' ? o.background : DEFAULT_FIGURE.background;
  const quality: FigureQuality = o?.quality === 'standard' || o?.quality === 'high' || o?.quality === 'best' ? o.quality : DEFAULT_FIGURE.quality;
  return { scale, background, quality };
}

/** the file name a figure is saved under, e.g. "5T35-figure-3840x2160.png" */
export function figureFileName(id: string | undefined, width: number, height: number, background: FigureBackground): string {
  const base = (id ?? 'GiriBio3DViz').replace(/[^\w.-]+/g, '_').slice(0, 40) || 'GiriBio3DViz';
  return `${base}-figure-${width}x${height}${background === 'transparent' ? '-transparent' : ''}.png`;
}
