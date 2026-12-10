import { canonicalStringify } from './serialize';
import type { Scene } from './types';

export interface SceneChange {
  op: 'add' | 'remove' | 'change';
  /** e.g. "representations[cartoon-main]" (by id, never by index) or "camera" */
  path: string;
  before?: unknown;
  after?: unknown;
}

const same = (a: unknown, b: unknown) => canonicalStringify(a) === canonicalStringify(b);
const LISTS = ['structures', 'selections', 'representations', 'parts', 'comments'] as const;

/** Structural diff matching list items by `id`, so reordering is not a change. */
export function diffScenes(a: Scene, b: Scene): SceneChange[] {
  const out: SceneChange[] = [];
  for (const key of LISTS) {
    const ma = new Map<string, { id: string }>((a[key] as { id: string }[]).map((x) => [x.id, x]));
    const mb = new Map<string, { id: string }>((b[key] as { id: string }[]).map((x) => [x.id, x]));
    for (const [id, x] of ma) {
      const y = mb.get(id);
      if (!y) out.push({ op: 'remove', path: `${key}[${id}]`, before: x });
      else if (!same(x, y)) out.push({ op: 'change', path: `${key}[${id}]`, before: x, after: y });
    }
    for (const [id, y] of mb) if (!ma.has(id)) out.push({ op: 'add', path: `${key}[${id}]`, after: y });
  }
  for (const key of ['meta', 'camera', 'render'] as const) {
    if (!same(a[key], b[key])) out.push({ op: 'change', path: key, before: a[key], after: b[key] });
  }
  return out;
}
