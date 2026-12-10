import { describe, expect, it } from 'vitest';
import path from 'node:path';
import { resolveSelection } from '@vizu/select';
import { loadTable } from '../../select/src/test-table';
import { importScript } from './import-script';
import { validateScene } from './validate';

const fixtures = path.resolve(__dirname, '../../../tests/fixtures');
const PML = `# open the MZ1 complex and look at the pocket
fetch 5T35
select pocket, polymer within 5 of organic
show sticks, pocket
show cartoon
color red, pocket
color 0x0072b2, polymer
set_view (1,0,0, 0,1,0, 0,0,1, 0,0,-100, 0,0,0, 50,150,0)
hide everything
bg_color white
select weird, resi 1 and foo
show spheres, resn ZZZ ; zoom pocket
ray 800,600
`;
const CXC = `open 5t35
show protein cartoons
show ligand atoms
style ligand sphere
color ligand magenta
color protein #0072b2 target c
view
lighting soft
open local.pdb
show nonsense atoms
`;

describe('PyMOL script', () => {
  const r = importScript(PML);

  it('is recognised as PyMOL and gives a valid scene that opens the structure', () => {
    expect(r.dialect).toBe('pymol');
    expect(r.scene).not.toBeNull();
    expect(validateScene(r.scene)).toEqual([]);
    expect(r.scene!.structures[0]!.source).toEqual({ type: 'pdb-id', id: '5T35' });
  });

  it('keeps the selections as pymol{} expressions, shows them, and applies colours in order', () => {
    const sc = r.scene!;
    expect(sc.selections.map((s) => s.expr.text)).toEqual(['pymol{polymer within 5 of organic}', 'pymol{resn ZZZ}']);
    const reps = sc.representations.map((x) => [x.type, sc.selections.find((s) => s.id === x.selection)?.label ?? 'all', x.color]);
    expect(reps).toEqual([
      ['ball-and-stick', 'polymer within 5 of organic', { kind: 'uniform', color: '#ff0000' }],
      ['cartoon', 'all', { kind: 'chain' }],
      ['spacefill', 'resn ZZZ', { kind: 'element' }],
    ]);
  });

  it('reports every line it did not import, with its line number and a reason', () => {
    const by = (needle: string) => r.skipped.find((s) => s.text.includes(needle));
    expect(by('set_view')!.line).toBe(8);
    expect(by('set_view')!.reason).toMatch(/camera/);
    expect(by('hide everything')!.reason).toMatch(/not part of the imported subset/);
    expect(by('bg_color')!.reason).toMatch(/subset/);
    expect(by('select weird')!.reason).toMatch(/selection not understood/);
    expect(by('zoom')!.reason).toMatch(/subset/); // the second statement on a ; line is reported too
    expect(by('ray')!.line).toBe(13);
    // the colour for "polymer" was never attached to something shown on its own
    expect(r.skipped.some((s) => /colours a selection that is never shown on its own/.test(s.reason))).toBe(true);
  });

  it('its selection means what PyMOL means: checked against a plain geometric search on the real structure', async () => {
    const L = await loadTable(path.join(fixtures, '5t35.bcif'));
    const t = L.table;
    const ctx = { universe: Array.from({ length: t.n }, (_, i) => i), atoms: L.selector, term: () => 'no terms' as const };
    const got = resolveSelection(r.scene!.selections[0]!.expr.text, ctx);
    expect(got.ok).toBe(true);
    const lig = [...Array(t.n).keys()].filter((i) => t.kind[i] === 'ligand');
    const expected = new Set<number>();
    for (let i = 0; i < t.n; i++) {
      if (t.kind[i] !== 'polymer') continue;
      for (const j of lig) if (Math.hypot(t.x[i]! - t.x[j]!, t.y[i]! - t.y[j]!, t.z[i]! - t.z[j]!) <= 5) { expected.add(i); break; }
    }
    expect(expected.size).toBeGreaterThan(50);
    expect(got.atoms).toEqual(expected);
  });
});

describe('ChimeraX script', () => {
  const r = importScript(CXC);

  it('is recognised as ChimeraX and opens the entry (open 5t35)', () => {
    expect(r.dialect).toBe('chimerax');
    expect(validateScene(r.scene)).toEqual([]);
    expect(r.scene!.structures[0]!.source).toEqual({ type: 'pdb-id', id: '5T35' });
  });

  it('maps show/style/color to representations: cartoon of the protein, spheres for the ligand', () => {
    const sc = r.scene!;
    const reps = sc.representations.map((x) => [x.type, sc.selections.find((s) => s.id === x.selection)!.expr.text, x.color]);
    expect(reps).toEqual([
      ['cartoon', 'chimerax{protein}', { kind: 'uniform', color: '#0072b2' }],
      ['spacefill', 'chimerax{ligand}', { kind: 'uniform', color: '#ff00ff' }],
    ]);
  });

  it('reports the rest: camera, lighting, local files, and a selection it cannot parse', () => {
    const reasons = Object.fromEntries(r.skipped.map((s) => [s.text.split(' ')[0] + ' ' + (s.text.split(' ')[1] ?? ''), s.reason]));
    expect(r.skipped.find((s) => s.text === 'view')!.reason).toMatch(/camera/);
    expect(r.skipped.find((s) => s.text.startsWith('lighting'))!.reason).toMatch(/subset/);
    expect(r.skipped.find((s) => s.text.startsWith('open local'))!.reason).toMatch(/local files cannot be imported/);
    expect(r.skipped.find((s) => s.text.startsWith('show nonsense'))!.reason).toMatch(/selection not understood/);
    expect(Object.keys(reasons).length).toBe(r.skipped.length);
  });

  it('ligand and protein specs select what ChimeraX means (all ligand atoms; protein residues only)', async () => {
    const L = await loadTable(path.join(fixtures, '5t35.bcif'));
    const t = L.table;
    const ctx = { universe: Array.from({ length: t.n }, (_, i) => i), atoms: L.selector, term: () => 'no terms' as const };
    const lig = resolveSelection('chimerax{ligand}', ctx);
    const prot = resolveSelection('chimerax{protein}', ctx);
    expect(lig.atoms.size).toBe([...Array(t.n).keys()].filter((i) => t.kind[i] === 'ligand').length);
    expect(prot.atoms.size).toBe([...Array(t.n).keys()].filter((i) => t.kind[i] === 'polymer' && t.polymer[i] === 'protein').length);
  });
});

describe('named selections, alphafold and edge cases', () => {
  it('names are substituted into later commands (PyMOL select, ChimeraX name)', () => {
    const a = importScript('fetch 1CBS\nselect site, resn REA around 4\nshow sticks, site\n');
    expect(a.scene!.selections[0]!.expr.text).toBe('pymol{resn REA around 4}');
    const b = importScript('open 1cbs\nname lig ligand\nshow lig atoms\n');
    expect(b.scene!.selections[0]!.expr.text).toBe('chimerax{ligand}');
  });

  it('ChimeraX can open an AlphaFold model', () => {
    expect(importScript('open alphafold:P04637\nshow protein cartoons\n').scene!.structures[0]!.source).toEqual({ type: 'alphafold', accession: 'P04637' });
    expect(importScript('alphafold fetch P69905\ncartoon protein\n').scene!.structures[0]!.source).toEqual({ type: 'alphafold', accession: 'P69905' });
  });

  it('a script that opens nothing gives no scene and says why; only the first structure is used', () => {
    const none = importScript('show sticks, all\n');
    expect(none.scene).toBeNull();
    expect(none.skipped.some((s) => /structure to open is required/.test(s.reason))).toBe(true);
    const two = importScript('fetch 1CBS\nfetch 5T35\n');
    expect(two.scene!.structures).toHaveLength(1);
    expect(two.skipped[0]!.reason).toMatch(/only the first structure/);
    expect(importScript('').scene).toBeNull();
  });

  it('colours: hex, 0x and the unambiguous names work; an ambiguous name is refused, not guessed', () => {
    const r = importScript('fetch 1CBS\nshow sticks, all\ncolor orange\n');
    expect(r.skipped.find((s) => s.text === 'color orange')!.reason).toMatch(/not in the import table/);
    const ok = importScript('fetch 1CBS\nshow sticks, all\ncolor green\n');
    expect(ok.scene!.representations[0]!.color).toEqual({ kind: 'uniform', color: '#00ff00' });
    const cx = importScript('open 1cbs\nshow ligand atoms\ncolor ligand green\n');
    expect(cx.skipped.some((s) => /not in the import table/.test(s.reason))).toBe(true); // ChimeraX green is not assumed
  });
});
