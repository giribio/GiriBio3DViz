/**
 * Figure: save the 3D view as a larger picture for a paper or slide: size (1x to 4x), background (as on screen, transparent
 * or white) and quality. Choices are remembered in this browser.
 */
import { cleanFigureOptions, figureFileName, FIGURE_SCALES, type FigureBackground, type FigureOptions, type FigureQuality, type ViewerAdapter } from '@vizu/core';

type Child = Node | string | null | undefined | false;
function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, string> = {}, ...kids: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) el.setAttribute(k, v);
  for (const k of kids) if (k) el.append(k);
  return el;
}

export interface FigureApi {
  open(): void;
  close(): void;
  attach(viewer: ViewerAdapter, nameOf?: () => string | undefined): void;
  options(): FigureOptions;
  /** renders and downloads; resolves to the file name, or null when it could not */
  save(): Promise<string | null>;
}

const KEY = 'vizu.figure';

export function createFigure(host: HTMLElement): FigureApi {
  let viewer: ViewerAdapter | null = null;
  let nameOf: () => string | undefined = () => undefined;
  let busy = false;
  let store: Storage | null = null;
  try { store = window.localStorage; } catch { /* blocked: choices last for this visit only */ }
  const load = (): FigureOptions => { try { return cleanFigureOptions(JSON.parse(store?.getItem(KEY) ?? 'null')); } catch { return cleanFigureOptions(null); } };
  let opts = load();

  const select = (id: string, label: string, choices: [string, string][], value: string) => {
    const s = h('select', { id, 'aria-label': label }, ...choices.map(([v, t]) => { const o = h('option', { value: v }, t); if (v === value) o.selected = true; return o; }));
    return h('label', { class: 'row' }, h('span', {}, label), s);
  };
  const sizeRow = select('figure-size', 'Size', FIGURE_SCALES.map((n) => [String(n), n === 1 ? 'As on screen' : `${n} times larger`] as [string, string]), String(opts.scale));
  const bgRow = select('figure-bg', 'Background', [['scene', 'As on screen'], ['transparent', 'Transparent'], ['white', 'White']], opts.background);
  const qRow = select('figure-quality', 'Quality', [['standard', 'Standard (fast)'], ['high', 'High (soft shadows)'], ['best', 'Best (a few seconds)']], opts.quality);
  const saveBtn = h('button', { id: 'figure-save', type: 'button' }, 'Save picture (PNG)');
  const msg = h('p', { id: 'figure-msg', class: 'fine', role: 'status', 'aria-live': 'polite' });
  const closeBtn = h('button', { id: 'figure-close', type: 'button', class: 'x', 'aria-label': 'Close figure' }, '×');
  const card = h('aside', { id: 'figure-card', 'aria-label': 'Figure', hidden: '' },
    h('div', { class: 'card-head' }, h('span', {}, 'Figure'), closeBtn),
    sizeRow, bgRow, qRow,
    h('div', { class: 'inline' }, saveBtn), msg,
    h('p', { class: 'fine' }, 'Saves what is in the 3D view now, so set the camera and styles first. Larger sizes and higher quality take longer; the size is reduced if this graphics card cannot make it.'));
  host.append(card);

  const field = (row: HTMLElement) => row.querySelector('select')!;
  const read = (): FigureOptions => cleanFigureOptions({
    scale: Number(field(sizeRow).value),
    background: field(bgRow).value as FigureBackground,
    quality: field(qRow).value as FigureQuality,
  });
  const remember = () => { opts = read(); try { store?.setItem(KEY, JSON.stringify(opts)); } catch { /* keep going */ } };
  for (const r of [sizeRow, bgRow, qRow]) field(r).addEventListener('change', remember);

  const api: FigureApi = {
    open() { card.hidden = false; },
    close() { card.hidden = true; },
    attach(v, n) { viewer = v; nameOf = n ?? (() => v.structureKey()?.split(':')[0] || undefined); },
    options: () => opts,
    async save() {
      if (busy) return null;
      if (!viewer || !viewer.structureKey()) { msg.textContent = 'Open a structure first.'; return null; }
      busy = true; saveBtn.setAttribute('disabled', '');
      msg.textContent = 'Rendering…';
      try {
        await new Promise((r) => requestAnimationFrame(() => r(null))); // let the message paint before the heavy work
        const r = await viewer.figurePng(opts);
        const file = figureFileName(nameOf(), r.width, r.height, opts.background);
        const a = document.createElement('a'); a.href = r.dataUri; a.download = file; document.body.append(a); a.click(); a.remove();
        msg.textContent = `Saved ${file} (${r.width} × ${r.height} pixels)${r.clamped ? '. Smaller than asked: this graphics card cannot make it larger.' : '.'}`;
        return file;
      } catch (e) {
        msg.textContent = `Could not save the picture: ${e instanceof Error ? e.message : e}`;
        return null;
      } finally { busy = false; saveBtn.removeAttribute('disabled'); }
    },
  };
  saveBtn.addEventListener('click', () => { remember(); void api.save(); });
  closeBtn.addEventListener('click', api.close);
  (window as unknown as { __vizuFigure?: FigureApi & { last?: unknown } }).__vizuFigure = api; // test/debug handle
  return api;
}
