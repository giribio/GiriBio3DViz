import { SCENE_KIND, SCENE_VERSION, type Scene } from './types';
import { validateScene } from './validate';

export class SceneError extends Error {
  constructor(message: string, public readonly issues: { path: string; message: string }[] = []) {
    super(message);
    this.name = 'SceneError';
  }
}

export function createScene(partial: Partial<Scene> = {}): Scene {
  return {
    kind: SCENE_KIND,
    version: SCENE_VERSION,
    meta: {},
    structures: [],
    selections: [],
    representations: [],
    parts: [],
    camera: null,
    comments: [],
    ...partial,
  };
}

/** JSON with recursively sorted object keys: identical scenes give identical text (clean diffs, stable hashes). */
export function canonicalStringify(value: unknown, indent?: number): string {
  const sort = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(sort)
      : v && typeof v === 'object'
        ? Object.fromEntries(Object.keys(v as object).sort().map((k) => [k, sort((v as Record<string, unknown>)[k])]))
        : v;
  return JSON.stringify(sort(value), null, indent);
}

export const serializeScene = (scene: Scene, pretty = true) => canonicalStringify(scene, pretty ? 2 : undefined);

// --- migration -------------------------------------------------------------
/** Each entry upgrades a scene from version N to N+1. Add one whenever the schema changes. */
const MIGRATIONS: Record<number, (s: Record<string, unknown>) => Record<string, unknown>> = {};

export function migrateScene(raw: unknown): unknown {
  if (typeof raw !== 'object' || raw === null) return raw;
  let s = { ...(raw as Record<string, unknown>) };
  let v = typeof s.version === 'number' ? s.version : NaN;
  if (!Number.isFinite(v)) return s; // validator reports it
  if (v > SCENE_VERSION) {
    throw new SceneError(`Scene version ${v} is newer than this viewer supports (${SCENE_VERSION}). Update the app.`);
  }
  while (v < SCENE_VERSION) {
    const step = MIGRATIONS[v];
    if (!step) throw new SceneError(`No migration from scene version ${v}`);
    s = step(s);
    s.version = ++v;
  }
  return s;
}

/** Parse + migrate + validate. Throws SceneError listing every issue. */
export function parseScene(text: string): Scene {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    throw new SceneError(`Scene is not valid JSON: ${(e as Error).message}`);
  }
  const migrated = migrateScene(raw);
  const issues = validateScene(migrated);
  if (issues.length) throw new SceneError(`Invalid scene (${issues.length} problem${issues.length > 1 ? 's' : ''}): ${issues.map((i) => `${i.path || '(root)'}: ${i.message}`).join('; ')}`, issues);
  return migrated as Scene;
}
