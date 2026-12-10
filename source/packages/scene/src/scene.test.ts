import { describe, expect, it } from 'vitest';
import {
  SCENE_VERSION, SceneError, canonicalStringify, createScene, decodeSceneFromToken, diffScenes,
  encodeSceneToToken, parseScene, sceneFromUrl, sceneToShareUrl, serializeScene, toMolViewSpec,
  validateScene, type Scene,
} from './index';

/** A realistic degrader review scene: ternary complex with named PROTAC parts. */
const degrader = (): Scene =>
  createScene({
    meta: { title: 'BRD4-BD2 / dBET6 / CRBN', created: '2026-11-09T00:00:00Z' },
    structures: [{ id: 's1', source: { type: 'url', url: 'https://files.rcsb.org/download/6BOY.cif', format: 'mmcif' } }],
    selections: [
      { id: 'linker', label: 'PROTAC linker', structure: 's1', expr: { dialect: 'semantic', text: 'protac:linker' } },
      { id: 'warhead', label: 'BRD4 warhead', structure: 's1', expr: { dialect: 'semantic', text: 'protac:warhead' } },
      { id: 'chainA', label: 'Chain A', structure: 's1', expr: { dialect: 'mvs', text: '{"label_asym_id":"A"}' } },
    ],
    representations: [
      { id: 'cartoon', structure: 's1', type: 'cartoon', color: { kind: 'chain' } },
      { id: 'linker-sticks', structure: 's1', selection: 'linker', type: 'ball-and-stick', color: { kind: 'uniform', color: '#e8590c' } },
      { id: 'chainA-rep', structure: 's1', selection: 'chainA', type: 'surface', color: { kind: 'uniform', color: 'teal' }, opacity: 0.5 },
    ],
    parts: [
      { id: 'p-linker', structure: 's1', modality: 'protac', role: 'linker', label: 'Linker', selection: 'linker', confidence: 0.92, source: 'auto' },
      { id: 'p-warhead', structure: 's1', modality: 'protac', role: 'warhead', label: 'Warhead', selection: 'warhead', source: 'manual' },
    ],
    camera: { position: [10, 20, 30], target: [0, 0, 0], up: [0, 1, 0] },
    comments: [{ id: 'c1', text: 'Linker clashes with CRBN loop?', author: 'ana', selection: 'linker' }],
  });

describe('validateScene', () => {
  it('accepts a complete scene', () => {
    expect(validateScene(degrader())).toEqual([]);
  });

  it('accepts an empty scene', () => {
    expect(validateScene(createScene())).toEqual([]);
  });

  it('reports every problem with a path, not just the first', () => {
    const s = degrader() as unknown as Record<string, unknown[]>;
    (s.representations![1] as Record<string, unknown>).selection = 'nope';
    (s.parts![0] as Record<string, unknown>).modality = 'banana';
    (s.structures![0] as Record<string, unknown>).id = '';
    const paths = validateScene(s).map((i) => i.path);
    expect(paths).toContain('representations[1].selection');
    expect(paths).toContain('parts[0].modality');
    expect(paths).toContain('structures[0].id');
  });

  it('rejects duplicate ids and dangling structure refs', () => {
    const s = degrader();
    s.selections.push({ ...s.selections[0]! });
    s.selections.push({ id: 'x', label: 'x', structure: 'ghost', expr: { dialect: 'pymol', text: 'all' } });
    const msgs = validateScene(s).map((i) => i.message).join(' | ');
    expect(msgs).toMatch(/duplicate id "linker"/);
    expect(msgs).toMatch(/unknown structure "ghost"/);
  });

  it('rejects a malformed semantic selection with its position, but does not parse other dialects', () => {
    const s = degrader();
    s.selections[0]!.expr = { dialect: 'semantic', text: 'protac:linker and (' };
    const issue = validateScene(s).find((i) => i.path === 'selections[0].expr.text');
    expect(issue?.message).toMatch(/Unexpected end of selection \(at character 19\)/);
    // a legacy dialect is opaque to the semantic parser: the same text is fine there
    s.selections[0]!.expr = { dialect: 'pymol', text: 'protac:linker and (' };
    expect(validateScene(s)).toEqual([]);
  });

  it('requires a plain-English label on every selection', () => {
    const s = degrader();
    (s.selections[0] as { label: string }).label = '';
    expect(validateScene(s).map((i) => i.path)).toContain('selections[0].label');
  });

  it('rejects bad camera, opacity and non-objects without throwing', () => {
    const s = degrader();
    (s.camera as unknown as { up: unknown }).up = [0, 1];
    s.representations[2]!.opacity = 3;
    const paths = validateScene(s).map((i) => i.path);
    expect(paths).toContain('camera.up');
    expect(paths).toContain('representations[2].opacity');
    expect(validateScene(null)).toHaveLength(1);
    expect(validateScene('x')).toHaveLength(1);
  });
});

describe('serialize / parse / migrate', () => {
  it('round-trips exactly', () => {
    const s = degrader();
    expect(parseScene(serializeScene(s))).toEqual(s);
  });

  it('is canonical: key order does not change output', () => {
    const a = { b: 1, a: { d: 2, c: 3 } };
    const b = { a: { c: 3, d: 2 }, b: 1 };
    expect(canonicalStringify(a)).toBe(canonicalStringify(b));
  });

  it('parseScene throws SceneError listing issues, and on bad JSON', () => {
    expect(() => parseScene('{not json')).toThrow(SceneError);
    try {
      parseScene(JSON.stringify({ ...degrader(), structures: 'x' }));
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(SceneError);
      expect((e as SceneError).issues.length).toBeGreaterThan(0);
    }
  });

  it('refuses scenes from a newer app version with a clear message', () => {
    const future = { ...degrader(), version: SCENE_VERSION + 1 };
    expect(() => parseScene(JSON.stringify(future))).toThrow(/newer than this viewer/);
  });
});

describe('diffScenes', () => {
  it('is empty for identical scenes and ignores list reordering', () => {
    const a = degrader();
    const b = degrader();
    b.representations.reverse();
    expect(diffScenes(a, b)).toEqual([]);
  });

  it('reports add / remove / change by id', () => {
    const a = degrader();
    const b = degrader();
    b.representations = b.representations.filter((r) => r.id !== 'cartoon');
    b.representations.find((r) => r.id === 'linker-sticks')!.color = { kind: 'uniform', color: 'red' };
    b.comments.push({ id: 'c2', text: 'ok now' });
    b.camera = null;
    const changes = diffScenes(a, b).map((c) => `${c.op} ${c.path}`).sort();
    expect(changes).toEqual([
      'add comments[c2]',
      'change camera',
      'change representations[linker-sticks]',
      'remove representations[cartoon]',
    ]);
  });
});

describe('share links', () => {
  it('round-trips through a token', async () => {
    const s = degrader();
    expect(await decodeSceneFromToken(await encodeSceneToToken(s))).toEqual(s);
  });

  it('compresses: token is shorter than the raw JSON', async () => {
    const s = degrader();
    expect((await encodeSceneToToken(s)).length).toBeLessThan(serializeScene(s, false).length);
  });

  it('puts the scene in the URL fragment and reads it back', async () => {
    const s = degrader();
    const { url, tooLong } = await sceneToShareUrl(s, 'https://viewer.example/app?x=1#old');
    expect(url.startsWith('https://viewer.example/app?x=1#scene=')).toBe(true);
    expect(url).not.toContain('#old');
    expect(tooLong).toBe(false);
    expect(await sceneFromUrl(url)).toEqual(s);
    expect(await sceneFromUrl('https://viewer.example/app')).toBeNull();
  });

  it('flags links that are too long to share reliably', async () => {
    const s = degrader();
    s.structures.push({ id: 'big', source: { type: 'inline', format: 'pdb', data: Array.from({ length: 4000 }, (_, i) => `ATOM ${i * 7919 % 100000}`).join('\n') } });
    expect((await sceneToShareUrl(s, 'https://v.example/')).tooLong).toBe(true);
  });

  it('rejects garbage tokens', async () => {
    await expect(decodeSceneFromToken('q.abc')).rejects.toThrow(/Unrecognised/);
    await expect(decodeSceneFromToken('z.!!!notbase64')).rejects.toThrow();
  });
});

describe('toMolViewSpec', () => {
  it('exports the expressible subset and reports what it dropped', () => {
    const { mvs, warnings } = toMolViewSpec(degrader());
    const root = (mvs as { root: { children: { kind: string; params: { url: string }; children: { params: { format: string }; children: { kind: string; children: { params: { selector: unknown } }[] }[] }[] }[] } }).root;
    const dl = root.children[0]!;
    expect(dl.kind).toBe('download');
    expect(dl.params.url).toContain('6BOY');
    expect(dl.children[0]!.params.format).toBe('mmcif');
    const comps = dl.children[0]!.children[0]!.children;
    expect(comps).toHaveLength(3);
    // the mvs-dialect selection is carried through as a real selector
    expect(comps.some((c) => JSON.stringify(c.params.selector) === '{"label_asym_id":"A"}')).toBe(true);
    // semantic selection, chain colouring, parts and comments are reported, not silently lost
    const w = warnings.join('\n');
    expect(w).toMatch(/semantic/);
    expect(w).toMatch(/chain colouring/);
    expect(w).toMatch(/2 modality part/);
    expect(w).toMatch(/1 comment/);
  });

  it('is deterministic (no wall-clock timestamp unless the scene has one)', () => {
    const s = degrader();
    delete s.meta.created;
    expect(JSON.stringify(toMolViewSpec(s).mvs)).toBe(JSON.stringify(toMolViewSpec(s).mvs));
  });
});
