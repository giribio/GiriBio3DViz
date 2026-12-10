import { describe, expect, it } from 'vitest';
import { createScene } from './serialize';
import { exportScript } from './export-script';
import { importScript } from './import-script';
import { validateScene } from './validate';
import type { Scene } from './types';

const scene = (): Scene => createScene({
  meta: { title: 'pocket view' },
  structures: [{ id: 's1', source: { type: 'pdb-id', id: '5T35' } }],
  selections: [
    { id: 'pocket', label: 'pocket', structure: 's1', expr: { dialect: 'semantic', text: 'pymol{polymer within 5 of organic}' } },
    { id: 'lig', label: 'ligand', structure: 's1', expr: { dialect: 'semantic', text: 'chimerax{ligand}' } },
    { id: 'iface', label: 'interface', structure: 's1', expr: { dialect: 'semantic', text: 'ternary:interface' } },
  ],
  representations: [
    { id: 'r1', structure: 's1', selection: 'pocket', type: 'ball-and-stick', color: { kind: 'uniform', color: '#D55E00' } },
    { id: 'r2', structure: 's1', type: 'cartoon', color: { kind: 'chain' } },
    { id: 'r3', structure: 's1', selection: 'lig', type: 'spacefill', color: { kind: 'uniform', color: '#0072b2' } },
    { id: 'r4', structure: 's1', selection: 'iface', type: 'ball-and-stick', color: { kind: 'element' } },
  ],
  camera: { position: [1, 2, 3], target: [0, 0, 0], up: [0, 1, 0] },
  comments: [{ id: 'c1', text: 'check this' }],
});

describe('export to PyMOL', () => {
  const r = exportScript(scene(), 'pymol');
  it('writes fetch, named selections, show and colour commands', () => {
    expect(r.text).toContain('fetch 5T35\n');
    expect(r.text).toContain('select pocket, polymer within 5 of organic\n');
    expect(r.text).toContain('show sticks, pocket\n');
    expect(r.text).toContain('color 0xd55e00, pocket\n');
    expect(r.text).toContain('show cartoon, all\n');
  });
  it('says what it could not export instead of dropping it: other-dialect and GiriBio3DViz-only selections, camera, comments', () => {
    expect(r.skipped.join('\n')).toMatch(/ligand: written in ChimeraX syntax/);
    expect(r.skipped.join('\n')).toMatch(/interface: uses GiriBio3DViz selection terms/);
    expect(r.skipped.join('\n')).toMatch(/camera/);
    expect(r.skipped.join('\n')).toMatch(/1 comment/);
    expect(r.text).toMatch(/# not exported - interface/);
    expect(r.exported).toBe(3); // fetch + pocket + cartoon
  });
});

describe('export to ChimeraX', () => {
  const r = exportScript(scene(), 'chimerax');
  it('writes open, show/style/color with ChimeraX specifications', () => {
    expect(r.text).toContain('open 5t35\n');
    expect(r.text).toContain('cartoon all\n');
    expect(r.text).toContain('show ligand atoms\nstyle ligand sphere\ncolor ligand #0072b2\n');
  });
  it('skips the PyMOL-syntax selection with its reason', () => {
    expect(r.skipped.join('\n')).toMatch(/pocket: written in PyMOL syntax/);
  });
  it('opens an AlphaFold model; PyMOL says it cannot', () => {
    const af = createScene({ structures: [{ id: 's1', source: { type: 'alphafold', accession: 'P04637' } }] });
    expect(exportScript(af, 'chimerax').text).toContain('open alphafold:P04637');
    expect(exportScript(af, 'pymol').skipped.join(' ')).toMatch(/AlphaFold model P04637 has no fetch command/);
  });
});

describe('round trip: export then import gives the same picture back', () => {
  it('PyMOL: structure, selection expression, representation type and colour all survive', () => {
    const back = importScript(exportScript(scene(), 'pymol').text, 'pymol');
    expect(back.scene).not.toBeNull();
    expect(validateScene(back.scene)).toEqual([]);
    expect(back.scene!.structures[0]!.source).toEqual({ type: 'pdb-id', id: '5T35' });
    const sc = back.scene!;
    const reps = sc.representations.map((x) => [x.type, sc.selections.find((s) => s.id === x.selection)?.expr.text ?? 'all', x.color]);
    expect(reps).toEqual([
      ['ball-and-stick', 'pymol{polymer within 5 of organic}', { kind: 'uniform', color: '#d55e00' }],
      ['cartoon', 'all', { kind: 'chain' }],
    ]);
  });

  it('ChimeraX: the same, for the selections written in ChimeraX', () => {
    const back = importScript(exportScript(scene(), 'chimerax').text, 'chimerax');
    const sc = back.scene!;
    const reps = sc.representations.map((x) => [x.type, sc.selections.find((s) => s.id === x.selection)?.expr.text ?? 'all', x.color]);
    expect(reps).toEqual([
      ['cartoon', 'all', { kind: 'chain' }],
      ['spacefill', 'chimerax{ligand}', { kind: 'uniform', color: '#0072b2' }],
    ]);
  });

  it('the comment lines the exporter writes are ignored by the importer, never mistaken for commands', () => {
    const text = exportScript(scene(), 'pymol').text;
    expect(importScript(text, 'pymol').skipped.filter((s) => /not exported/.test(s.text))).toEqual([]);
  });
});

describe('edge cases', () => {
  it('a scene with no structure, a url source, or an unsupported representation explains itself', () => {
    expect(exportScript(createScene(), 'pymol').skipped[0]).toMatch(/no structure/);
    const u = createScene({ structures: [{ id: 's1', source: { type: 'url', url: 'https://x/y.cif', format: 'mmcif' } }] });
    expect(exportScript(u, 'pymol').skipped.join(' ')).toMatch(/url structure source/);
    const c = createScene({ structures: [{ id: 's1', source: { type: 'pdb-id', id: '1CBS' } }], representations: [{ id: 'r', structure: 's1', type: 'carbohydrate', color: { kind: 'element' } }] });
    expect(exportScript(c, 'pymol').skipped.join(' ')).toMatch(/carbohydrate is not exported/);
  });
});
