import { beforeAll, describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { RDKit } from './core';
import { analyzeMolecule } from './analyze';
import { CONTROLS, PROTACS } from './protac-fixtures';
import { COMPUTED_COLUMNS, MAX_COMPOUNDS, cell, extraColumns, parseCompoundTable, sarRow, sortRows, toCsv, type CompoundInput, type SarColumn, type SarRow } from './sar';

const require = createRequire(import.meta.url);
let R: RDKit;
beforeAll(async () => {
  const dist = path.dirname(require.resolve('@rdkit/rdkit'));
  R = await (require('@rdkit/rdkit') as (o: unknown) => Promise<RDKit>)({ locateFile: (f: string) => path.join(dist, f) });
}, 60_000);

const row = (name: string, smiles: string, extra: Record<string, string> = {}) => {
  const c: CompoundInput = { line: 1, name, smiles, extra };
  return sarRow(c, analyzeMolecule(R, { input: { format: 'smiles', data: smiles } }));
};

describe('parseCompoundTable', () => {
  it('reads CSV with a header, quotes and extra columns', () => {
    const t = parseCompoundTable('name,smiles,DC50 (nM),note\nA,CCO,12,"has, comma"\nB,CCN,"<5",\n');
    expect(t.errors).toEqual([]);
    expect(t.extraColumns).toEqual(['DC50 (nM)', 'note']);
    expect(t.compounds.map((c) => [c.name, c.smiles])).toEqual([['A', 'CCO'], ['B', 'CCN']]);
    expect(t.compounds[0]!.extra.note).toBe('has, comma');
    expect(t.compounds[1]!.extra['DC50 (nM)']).toBe('<5');
  });

  it('detects tab and semicolon separators, in any column order', () => {
    expect(parseCompoundTable('SMILES\tId\nCCO\tx1').compounds[0]).toMatchObject({ name: 'x1', smiles: 'CCO' });
    expect(parseCompoundTable('id;canonical_smiles;pDC50\nx1;CCO;7.2').compounds[0]).toMatchObject({ name: 'x1', smiles: 'CCO', extra: { pDC50: '7.2' } });
  });

  it('accepts bare SMILES, one per line, with an optional name after a space', () => {
    const t = parseCompoundTable('CCO ethanol\nCCN\n# a comment\n\nc1ccccc1 benzene');
    expect(t.compounds.map((c) => [c.name, c.smiles])).toEqual([['ethanol', 'CCO'], ['compound 2', 'CCN'], ['benzene', 'c1ccccc1']]);
  });

  it('reports rows without a SMILES and tells you about empty input, never throws', () => {
    const t = parseCompoundTable('name,smiles\nA,CCO\nB,\n');
    expect(t.compounds).toHaveLength(1);
    expect(t.errors[0]).toMatch(/Line 3: no SMILES/);
    expect(parseCompoundTable('  \n').errors[0]).toMatch(/Nothing to read/);
  });

  it('caps the table size and says so', () => {
    const big = 'smiles\n' + Array.from({ length: MAX_COMPOUNDS + 20 }, () => 'CCO').join('\n');
    const t = parseCompoundTable(big);
    expect(t.compounds).toHaveLength(MAX_COMPOUNDS);
    expect(t.errors.join(' ')).toContain(`first ${MAX_COMPOUNDS}`);
  });
});

describe('sarRow (computed columns from RDKit and the PROTAC splitter)', () => {
  it('gives real descriptors for a small molecule (aspirin)', () => {
    const r = row('aspirin', 'CC(=O)Oc1ccccc1C(=O)O');
    expect(r.valid).toBe(true);
    expect(r.mw).toBeCloseTo(180.042, 2);
    expect(r.heavy).toBe(13);
    expect(r.hbd).toBe(1);
    expect(r.tpsa).toBeCloseTo(63.6, 1);
    expect(r.split).toBe('no-e3'); // not a degrader: no part sizes
    expect(r.linkerAtoms).toBeUndefined();
  });

  it('splits a PROTAC and reports E3 family and the size of each part (dBET6: 19 / 17 / 23 atoms)', () => {
    const p = PROTACS.find((x) => x.name === 'dBET6')!;
    const r = row(p.name, p.smiles);
    expect(r.split).toBe('ok');
    expect(r.e3).toBe('CRBN');
    expect([r.e3Atoms, r.linkerAtoms, r.warheadAtoms]).toEqual([19, 17, 23]);
    expect(r.mw!).toBeGreaterThan(700);
  });

  it('keeps an unreadable structure as a row with the reason, so nothing disappears', () => {
    const r = row('broken', 'C1CC(');
    expect(r.valid).toBe(false);
    expect(r.problem).toBeTruthy();
  });

  it('every fixture degrader gets its published E3 family', () => {
    for (const p of PROTACS) expect(row(p.name, p.smiles).e3, p.name).toBe(p.e3);
    // controls: E3 binders and a warhead alone are not degraders, and a kinase inhibitor has no E3 ligand
    for (const [name, c] of Object.entries(CONTROLS)) expect(row(name, c.smiles).split, name).not.toBe('ok');
    expect(row('thalidomide', CONTROLS.thalidomide.smiles).e3).toBe('CRBN');
    expect(row('imatinib', CONTROLS.imatinib.smiles).e3).toBeUndefined();
  });
});

describe('sorting, extra columns and CSV export', () => {
  let rows: SarRow[] = [];
  let cols: SarColumn[] = [];
  beforeAll(() => {
    rows = [row('a', 'CCO', { act: '10' }), row('b', 'CCCCCC', { act: '<2' }), row('c', 'C1CC(', { act: '' }), row('d', 'CCN', { act: 'n/a' })];
    cols = extraColumns(['act'], rows);
  });

  it('flags a column numeric only when every value is a number (a leading < or > is allowed)', () => {
    expect(extraColumns(['act'], rows.slice(0, 2))[0]!.numeric).toBe(true);
    expect(cols[0]!.numeric).toBe(false); // "n/a" present
  });

  it('sorts numbers numerically (not as text) and sinks rows with no value, in both directions', () => {
    const mw = COMPUTED_COLUMNS.find((c) => c.key === 'mw')!;
    expect(sortRows(rows, mw, 1).map((r) => r.name)).toEqual(['d', 'a', 'b', 'c']); // 45.06 < 46.07 < 86.1; the invalid row last
    expect(sortRows(rows, mw, -1).map((r) => r.name)).toEqual(['b', 'a', 'd', 'c']);
    const act = extraColumns(['act'], rows.slice(0, 2))[0]!;
    expect(cell(rows[1]!, act)).toBe(2);
    expect(sortRows(rows.slice(0, 2), act, 1).map((r) => r.name)).toEqual(['b', 'a']);
  });

  it('exports CSV with quoting, rounded numbers, and the reason for invalid rows', () => {
    const csv = toCsv(rows, [COMPUTED_COLUMNS[0]!, ...cols]);
    const lines = csv.trim().split('\n');
    expect(lines[0]).toBe('name,smiles,MW,act,note');
    expect(lines[1]).toBe('a,CCO,46.042,10,');
    expect(lines[3]!.startsWith('c,C1CC(,,,')).toBe(true);
    expect(lines[3]!.length).toBeGreaterThan('c,C1CC(,,,'.length); // the reason follows
  });
});
