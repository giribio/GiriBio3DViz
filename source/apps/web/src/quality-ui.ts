/**
 * Display quality: Auto / Low / Medium / High, chosen from a small selector in the top-right bar or from Ctrl+K.
 * The choice is kept in this browser (`vizu.quality`); `?quality=high` in a link wins for that visit.
 */
import type { ViewerAdapter } from '@vizu/core';
import { effectivePixelRatio, isQualityLevel, QUALITY_LEVELS, type QualityLevel } from '@vizu/render-profile';

const KEY = 'vizu.quality';
const LABEL: Record<QualityLevel, string> = { auto: 'Auto', low: 'Low', medium: 'Medium', high: 'High' };
const HINT: Record<QualityLevel, string> = {
  auto: 'Auto: chosen from this computer and lowered when it is slow',
  low: 'Low: fastest, plain shading',
  medium: 'Medium: smooth edges and outlines',
  high: 'High: sharpest, with soft shadows between atoms (needs a good graphics card)',
};

/** the level to start with: the link's ?quality=, else what was chosen last time, else auto */
export function initialQuality(params: URLSearchParams): QualityLevel {
  const fromLink = params.get('quality');
  if (isQualityLevel(fromLink)) return fromLink;
  try { const s = window.localStorage.getItem(KEY); if (isQualityLevel(s)) return s; } catch { /* blocked */ }
  return 'auto';
}

export interface QualityApi {
  level(): QualityLevel;
  set(level: QualityLevel): void;
  attach(viewer: ViewerAdapter): void;
}

export function createQuality(initial: QualityLevel, onChange: (l: QualityLevel) => void = () => {}): { api: QualityApi; element: HTMLElement } {
  let viewer: ViewerAdapter | null = null;
  let current = initial;
  const select = document.createElement('select');
  select.id = 'quality-select';
  select.setAttribute('aria-label', 'Display quality');
  for (const l of QUALITY_LEVELS) {
    const o = document.createElement('option');
    o.value = l; o.textContent = `Quality: ${LABEL[l]}`; o.title = HINT[l];
    if (l === current) o.selected = true;
    select.append(o);
  }
  const note = document.createElement('span');
  note.id = 'quality-note'; note.className = 'sr-only'; note.setAttribute('role', 'status'); note.setAttribute('aria-live', 'polite');

  const api: QualityApi = {
    level: () => current,
    set(level) {
      current = level;
      select.value = level;
      try { window.localStorage.setItem(KEY, level); } catch { /* kept for this visit only */ }
      viewer?.setQualityLevel(level);
      note.textContent = viewer ? `${HINT[level]}. Drawing ${effectivePixelRatio(viewer.activeQuality, window.devicePixelRatio).toFixed(2)} pixels per screen pixel.` : HINT[level];
      select.title = HINT[level];
      onChange(level);
    },
    attach(v) { viewer = v; if (v.qualityLevel !== current) v.setQualityLevel(current); select.title = HINT[current]; },
  };
  select.addEventListener('change', () => api.set(select.value as QualityLevel));
  select.title = HINT[current];
  const element = document.createElement('span');
  element.append(select, note);
  (window as unknown as { __vizuQuality?: QualityApi }).__vizuQuality = api; // test/debug handle
  return { api, element };
}
