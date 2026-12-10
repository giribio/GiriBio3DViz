/**
 * Views: undo / redo of camera moves, and named saved views, in a small card under the top-right buttons.
 * The camera is recorded each time it comes to rest (mouse, hands or a stored view), so one hand movement is one undo step.
 */
import type { ViewerAdapter } from '@vizu/core';
import { SavedViews, ViewHistory, type CameraView } from './views';

type Child = Node | string | null | undefined | false;
function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, string> = {}, ...kids: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) el.setAttribute(k, v);
  for (const k of kids) if (k) el.append(k);
  return el;
}

export interface ViewsApi {
  open(): void;
  close(): void;
  attach(viewer: ViewerAdapter): void;
  undo(): boolean;
  redo(): boolean;
  canUndo(): boolean;
  canRedo(): boolean;
  /** saves the camera as it is now; returns the name used, or null when there is no structure on screen */
  save(name?: string): string | null;
  go(name: string): boolean;
  names(): string[];
  focusName(): void;
}

export function createViews(host: HTMLElement, onChange: () => void = () => {}): ViewsApi {
  let viewer: ViewerAdapter | null = null;
  let key: string | null = null;
  let stop: (() => void) | null = null;
  const history = new ViewHistory();
  let store: Storage | null = null;
  try { store = window.localStorage; } catch { /* blocked: views last for this visit only */ }
  const saved = new SavedViews(store);

  const undoBtn = h('button', { id: 'views-undo', type: 'button', 'aria-keyshortcuts': 'Control+Z' }, '↶ Undo');
  const redoBtn = h('button', { id: 'views-redo', type: 'button', 'aria-keyshortcuts': 'Control+Shift+Z' }, 'Redo ↷');
  const nameInput = h('input', { id: 'views-name', type: 'text', placeholder: 'Name this view, e.g. linker close-up', 'aria-label': 'Name for the saved view', maxlength: '60', autocomplete: 'off' });
  const saveBtn = h('button', { id: 'views-save', type: 'button' }, 'Save');
  const list = h('ul', { id: 'views-list', 'aria-label': 'Saved views' });
  const msg = h('p', { id: 'views-msg', class: 'fine', role: 'status', 'aria-live': 'polite' });
  const closeBtn = h('button', { id: 'views-close', type: 'button', class: 'x', 'aria-label': 'Close views' }, '×');
  const card = h('aside', { id: 'views-card', 'aria-label': 'Views', hidden: '' },
    h('div', { class: 'card-head' }, h('span', {}, 'Views'), closeBtn),
    h('div', { class: 'inline' }, undoBtn, redoBtn),
    h('div', { class: 'cmd' }, nameInput, saveBtn), list, msg,
    h('p', { class: 'fine' }, 'Undo and redo step through where the camera has rested (Ctrl+Z, Ctrl+Shift+Z). Saved views are kept in this browser, for this structure.'));
  host.append(card);

  const say = (t: string) => { msg.textContent = t; };
  function syncKey() {
    const k = viewer?.structureKey() ?? null;
    if (k !== key) { key = k; history.clear(); render(); }
  }
  function render() {
    undoBtn.toggleAttribute('disabled', !history.canUndo);
    redoBtn.toggleAttribute('disabled', !history.canRedo);
    list.replaceChildren();
    const items = key ? saved.list(key) : [];
    if (!items.length) list.append(h('li', { class: 'empty fine' }, key ? 'No saved views for this structure yet.' : 'Open a structure to save views.'));
    for (const e of items) {
      const go = h('button', { type: 'button', class: 'go', 'data-name': e.name }, e.name);
      const del = h('button', { type: 'button', class: 'del x', 'aria-label': `Delete the view ${e.name}`, 'data-name': e.name }, '×');
      go.addEventListener('click', () => api.go(e.name));
      del.addEventListener('click', () => { if (key) saved.remove(key, e.name); say(`Deleted "${e.name}".`); render(); onChange(); });
      list.append(h('li', {}, go, del));
    }
  }

  const api: ViewsApi = {
    open() { syncKey(); card.hidden = false; render(); },
    close() { card.hidden = true; },
    attach(v) {
      viewer = v;
      stop?.();
      stop = v.onViewSettled((view: CameraView) => { syncKey(); if (key) { history.push(view); render(); onChange(); } });
    },
    canUndo: () => history.canUndo,
    canRedo: () => history.canRedo,
    undo() {
      const v = history.undo();
      if (!v || !viewer) return false;
      viewer.setView(v);
      say('Went back to the previous view.'); render(); onChange();
      return true;
    },
    redo() {
      const v = history.redo();
      if (!v || !viewer) return false;
      viewer.setView(v);
      say('Went forward to the next view.'); render(); onChange();
      return true;
    },
    save(name = '') {
      syncKey();
      const view = viewer?.getView();
      if (!viewer || !key || !view) { say('Open a structure first.'); return null; }
      const used = saved.save(key, name, view);
      say(`Saved "${used}".`); render(); onChange();
      return used;
    },
    go(name) {
      syncKey();
      const e = key ? saved.find(key, name) : undefined;
      if (!e || !viewer) { say('That view is not saved for this structure.'); return false; }
      viewer.setView(e.view);
      say(`Went to "${e.name}".`);
      return true;
    },
    names() { syncKey(); return key ? saved.list(key).map((e) => e.name) : []; },
    focusName() { api.open(); nameInput.focus(); },
  };

  undoBtn.addEventListener('click', () => api.undo());
  redoBtn.addEventListener('click', () => api.redo());
  saveBtn.addEventListener('click', () => { if (api.save(nameInput.value)) nameInput.value = ''; });
  nameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); saveBtn.click(); } });
  closeBtn.addEventListener('click', api.close);
  // Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y undo and redo the view, except while typing in a field
  document.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    const k = e.key.toLowerCase();
    if (k === 'z' && !e.shiftKey) { if (api.undo()) e.preventDefault(); }
    else if ((k === 'z' && e.shiftKey) || k === 'y') { if (api.redo()) e.preventDefault(); }
  });
  render();
  (window as unknown as { __vizuViews?: ViewsApi }).__vizuViews = api; // test/debug handle
  return api;
}
