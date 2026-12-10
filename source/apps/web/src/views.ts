/**
 * View history (undo / redo of camera moves) and named saved views. No DOM and no Mol* here, so it can be tested alone.
 * A stored view is only meaningful for the structure it was made on, so everything is keyed by a structure key.
 */
import type { CameraView } from '@vizu/core';

export type { CameraView };

const dist = (a: number[], b: number[]) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);

/** are these two views the same to the eye? (tolerance is relative to how far the camera is from its target) */
export function sameView(a: CameraView, b: CameraView, tol = 2e-3): boolean {
  const scale = Math.max(1e-6, dist(a.position, a.target));
  return dist(a.position, b.position) <= tol * scale && dist(a.target, b.target) <= tol * scale && dist(a.up, b.up) <= tol;
}

/** The stack of views the camera has rested at. `push` is called with each settled view; `undo` and `redo` walk along it. */
export class ViewHistory {
  private stack: CameraView[] = [];
  private i = -1;
  constructor(private readonly max = 60) {}

  get canUndo() { return this.i > 0; }
  get canRedo() { return this.i >= 0 && this.i < this.stack.length - 1; }
  get size() { return this.stack.length; }
  get current(): CameraView | null { return this.stack[this.i] ?? null; }

  /** a new resting view; it replaces the redo branch. The view we are already at (for example one just restored) is not added twice. */
  push(v: CameraView): void {
    if (this.current && sameView(this.current, v)) return;
    this.stack.length = this.i + 1;
    this.stack.push(v);
    if (this.stack.length > this.max) this.stack.shift();
    this.i = this.stack.length - 1;
  }
  undo(): CameraView | null { return this.canUndo ? this.stack[--this.i]! : null; }
  redo(): CameraView | null { return this.canRedo ? this.stack[++this.i]! : null; }
  clear(): void { this.stack = []; this.i = -1; }
}

export interface SavedView { name: string; view: CameraView; at: number }
export interface Store { getItem(k: string): string | null; setItem(k: string, v: string): void }

const KEY = 'vizu.views';
const MAX_PER_STRUCTURE = 40;
const num3 = (v: unknown): v is [number, number, number] => Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number' && Number.isFinite(n));
const validView = (v: unknown): v is CameraView => { const o = v as CameraView | null; return !!o && num3(o.position) && num3(o.target) && num3(o.up) && typeof o.radius === 'number' && Number.isFinite(o.radius); };

/** named views, remembered in this browser per structure; a damaged store is ignored rather than breaking the viewer */
export class SavedViews {
  constructor(private readonly store: Store | null) {}

  private readAll(): Record<string, SavedView[]> {
    try {
      const raw = JSON.parse(this.store?.getItem(KEY) ?? '{}') as unknown;
      if (!raw || typeof raw !== 'object') return {};
      const out: Record<string, SavedView[]> = {};
      for (const [k, list] of Object.entries(raw as Record<string, unknown>)) {
        if (Array.isArray(list)) out[k] = list.filter((e): e is SavedView => !!e && typeof (e as SavedView).name === 'string' && validView((e as SavedView).view));
      }
      return out;
    } catch { return {}; }
  }
  private write(all: Record<string, SavedView[]>) { try { this.store?.setItem(KEY, JSON.stringify(all)); } catch { /* private mode or full: the views just last for this visit */ } }

  list(key: string): SavedView[] { return this.readAll()[key] ?? []; }

  /** saving under a name that exists replaces that view; returns the final name */
  save(key: string, name: string, view: CameraView, at = Date.now()): string {
    const clean = name.trim().replace(/\s+/g, ' ').slice(0, 60) || `View ${this.list(key).length + 1}`;
    const all = this.readAll();
    const list = (all[key] ?? []).filter((e) => e.name.toLowerCase() !== clean.toLowerCase());
    list.push({ name: clean, view, at });
    all[key] = list.slice(-MAX_PER_STRUCTURE);
    this.write(all);
    return clean;
  }
  remove(key: string, name: string): void {
    const all = this.readAll();
    all[key] = (all[key] ?? []).filter((e) => e.name !== name);
    if (!all[key]!.length) delete all[key];
    this.write(all);
  }
  find(key: string, name: string): SavedView | undefined { return this.list(key).find((e) => e.name.toLowerCase() === name.trim().toLowerCase()); }
}
