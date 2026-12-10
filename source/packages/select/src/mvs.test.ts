import { describe, expect, it } from 'vitest';
import path from 'node:path';
import { AtomSelector, mvsSelectorToIR, parseMvsSelector, resolveSceneExpression } from './index';
import { loadTable } from './test-table';

const fixtures = path.resolve(__dirname, '../../../tests/fixtures');

describe('MolViewSpec selectors on PDB 5T35', async () => {
  const L = await loadTable(path.join(fixtures, '5t35.bcif'));
  const ctx = { universe: Array.from({ length: L.table.n }, (_, i) => i), atoms: L.selector, term: () => 'no terms' as const };
  const t = L.table;
  const brute = (f: (i: number) => boolean) => { const s = new Set<number>(); for (let i = 0; i < t.n; i++) if (f(i)) s.add(i); return s; };
  const run = (text: string, dialect: 'mvs' | 'semantic' | 'pymol' = 'mvs') => resolveSceneExpression({ dialect, text }, ctx);

  it('label_asym_id picks exactly one chain instance', () => {
    const asym = t.asym[0]!;
    const r = run(JSON.stringify({ label_asym_id: asym }));
    expect(r.ok).toBe(true);
    expect([...r.atoms].sort()).toEqual([...brute((i) => t.asym[i] === asym)].sort());
    expect(r.atoms.size).toBeGreaterThan(0);
  });

  it('fields in one object are AND-ed and arrays are a union', () => {
    const asym = t.asym[0]!;
    const r = run(JSON.stringify({ label_asym_id: asym, beg_label_seq_id: 10, end_label_seq_id: 20 }));
    expect([...r.atoms].sort()).toEqual([...brute((i) => t.asym[i] === asym && t.labelSeq[i]! >= 10 && t.labelSeq[i]! <= 20)].sort());
    const two = run(JSON.stringify([{ label_asym_id: asym }, { label_asym_id: t.asym[t.n - 1]! }]));
    expect([...two.atoms].sort()).toEqual([...brute((i) => t.asym[i] === asym || t.asym[i] === t.asym[t.n - 1])].sort());
  });

  it('refuses unknown fields and malformed input with a message that names the problem', () => {
    expect(() => mvsSelectorToIR({ label_asym_idd: 'A' })).toThrow(/label_asym_idd/);
    expect(() => mvsSelectorToIR({ label_seq_id: 'ten' })).toThrow(/integer/);
    expect(() => parseMvsSelector('{not json')).toThrow(/valid JSON/);
    const bad = run('{"nope": 1}');
    expect(bad.ok).toBe(false);
    expect(bad.issues[0]!.message).toMatch(/nope/);
  });

  it('dialects and semantic text go through the same resolver', () => {
    const a = run('chain A', 'pymol');
    expect(a.ok).toBe(true);
    expect(a.atoms.size).toBe(brute((i) => t.chain[i] === 'A').size);
    expect(run('pymol{chain A}', 'semantic').atoms.size).toBe(a.atoms.size);
    expect(resolveSceneExpression({ dialect: 'smarts', text: 'C' }, ctx).ok).toBe(false);
  });

  it('is evaluated by AtomSelector directly too', () => {
    const idx = AtomSelector.indices(L.selector.evaluate(mvsSelectorToIR({ label_atom_id: 'CA' })));
    expect(idx.length).toBe(brute((i) => t.atomName[i] === 'CA').size);
  });
});
