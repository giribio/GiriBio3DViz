import { describe, expect, it } from 'vitest';
import path from 'node:path';
import type { AtomTable } from '@vizu/select';
import { loadTable } from '../../select/src/test-table';
import { analyzeInteractions, fingerprint, residueLabel, tanimoto } from './index';

const fixtures = path.resolve(__dirname, '../../../tests/fixtures');

describe('CRABP-II with retinoic acid (PDB 1CBS)', async () => {
  const L = await loadTable(path.join(fixtures, '1cbs.bcif'));
  const t = L.table;
  const lig = [...Array(t.n).keys()].filter((i) => t.kind[i] === 'ligand' && t.resName[i] === 'REA');
  const contacts = analyzeInteractions(t, lig);

  it('finds the retinoic acid atoms', () => expect(lig.length).toBe(22));

  it('finds the carboxylate being held by Arg132 (a charged group) and the Tyr134 hydroxyl', () => {
    // distances measured directly from the file: O1-Arg132 NH2 2.73 A, O1-Tyr134 OH 2.57 A, O2-Tyr134 OH 3.44 A
    const polar = contacts.filter((c) => c.type === 'polar');
    const byRes = new Map(polar.map((c) => [residueLabel(c.residue), c]));
    expect(byRes.get('Arg132')!.charged).toBe(true);
    expect(byRes.get('Arg132')!.distance).toBeCloseTo(2.73, 1);
    expect(byRes.get('Tyr134')!.distance).toBeCloseTo(2.57, 1);
    expect(byRes.get('Tyr134')!.charged).toBe(false);
    expect(byRes.has('Arg111')).toBe(false); // too far for a direct contact here (any link would be through water)
  });

  it('agrees with a plain all-pairs search (polar and hydrophobic)', () => {
    const polarEl = (e: string) => e === 'N' || e === 'O';
    const d = (i: number, j: number) => Math.hypot(t.x[i]! - t.x[j]!, t.y[i]! - t.y[j]!, t.z[i]! - t.z[j]!);
    const prot = [...Array(t.n).keys()].filter((i) => t.kind[i] === 'polymer');
    const polar = new Set<string>(), hydro = new Set<string>();
    const polarC = new Set(lig.filter((i) => t.element[i] === 'C' && lig.some((j) => polarEl(t.element[j]!) && d(i, j) < 1.75)));
    const APOLAR = new Set(['ALA', 'VAL', 'LEU', 'ILE', 'MET', 'PHE', 'TRP', 'PRO', 'TYR', 'CYS']);
    const BB = new Set(['N', 'CA', 'C', 'O', 'OXT']);
    for (const i of lig) for (const j of prot) {
      const dd = d(i, j), rk = `${t.asym[j]}|${t.resSeq[j]}`;
      if (polarEl(t.element[i]!) && polarEl(t.element[j]!) && dd >= 2.2 && dd <= 3.5) polar.add(rk);
      if (t.element[i] === 'C' && !polarC.has(i) && t.element[j] === 'C' && APOLAR.has(t.resName[j]!) && !BB.has(t.atomName[j]!) && dd >= 3.3 && dd <= 4.0) hydro.add(rk);
    }
    const mine = (type: string) => new Set(contacts.filter((c) => c.type === type).map((c) => `${c.residue.asym}|${c.residue.resSeq}`));
    expect(mine('polar')).toEqual(polar);
    expect(mine('hydrophobic')).toEqual(hydro);
    expect(hydro.size).toBeGreaterThan(3); // the retinoid sits in a hydrophobic pocket
  });

  it('is deterministic and its fingerprint compares to itself as 1', () => {
    const again = analyzeInteractions(t, lig);
    expect(JSON.stringify(again)).toBe(JSON.stringify(contacts));
    expect(tanimoto(fingerprint(contacts), fingerprint(again))).toBe(1);
  });
});

describe('aromatic stacking on a built geometry', () => {
  /** A PHE ring in the z=0 plane and a ligand ring placed relative to it. */
  function table(ligRing: [number, number, number][]) {
    const names = ['CG', 'CD1', 'CE1', 'CZ', 'CE2', 'CD2'];
    const phe = names.map((nm, k) => ({ n: nm, x: 1.4 * Math.cos((k * Math.PI) / 3), y: 1.4 * Math.sin((k * Math.PI) / 3), z: 0, res: 'PHE', kind: 'polymer' as const }));
    const lg = ligRing.map(([x, y, z]) => ({ n: 'C', x, y, z, res: 'LIG', kind: 'ligand' as const }));
    const atoms = [...phe, ...lg];
    const n = atoms.length;
    const t: AtomTable = {
      n, asym: atoms.map((a) => (a.kind === 'ligand' ? 'B' : 'A')), chain: atoms.map(() => 'A'), resSeq: atoms.map((a) => (a.kind === 'ligand' ? 200 : 10)), ins: atoms.map(() => ''),
      labelSeq: atoms.map((a) => (a.kind === 'ligand' ? 0 : 10)), resName: atoms.map((a) => a.res), atomName: atoms.map((a) => a.n), element: atoms.map(() => 'C'),
      x: atoms.map((a) => a.x), y: atoms.map((a) => a.y), z: atoms.map((a) => a.z), kind: atoms.map((a) => a.kind), polymer: atoms.map((a) => (a.kind === 'polymer' ? 'protein' : '')),
    };
    const ring = [6, 7, 8, 9, 10, 11];
    return { t, ring, lig: ring };
  }
  const hexagon = (cx: number, cy: number, cz: number, plane: 'xy' | 'xz'): [number, number, number][] =>
    [0, 1, 2, 3, 4, 5].map((k) => { const a = (k * Math.PI) / 3; return plane === 'xy' ? [cx + 1.4 * Math.cos(a), cy + 1.4 * Math.sin(a), cz] : [cx + 1.4 * Math.cos(a), cy, cz + 1.4 * Math.sin(a)]; });

  it('parallel rings 3.8 Å apart stack', () => {
    const { t, ring, lig } = table(hexagon(0, 0, 3.8, 'xy'));
    const c = analyzeInteractions(t, lig, { ligandRings: [ring] }).filter((x) => x.type === 'pi-stack');
    expect(c).toHaveLength(1);
    expect(c[0]!.geometry).toBe('parallel');
    expect(c[0]!.distance).toBeCloseTo(3.8, 1);
  });

  it('a perpendicular ring pointing its edge at the face is T-shaped', () => {
    const { t, ring, lig } = table(hexagon(0, 0, 5.2, 'xz'));
    const c = analyzeInteractions(t, lig, { ligandRings: [ring] }).filter((x) => x.type === 'pi-stack');
    expect(c).toHaveLength(1);
    expect(c[0]!.geometry).toBe('t-shaped');
  });

  it('rings 8 Å apart, or tilted 45°, do not count', () => {
    const far = table(hexagon(0, 0, 8, 'xy'));
    expect(analyzeInteractions(far.t, far.lig, { ligandRings: [far.ring] }).filter((x) => x.type === 'pi-stack')).toHaveLength(0);
    const s = Math.SQRT1_2;
    const tilted: [number, number, number][] = [0, 1, 2, 3, 4, 5].map((k) => { const a = (k * Math.PI) / 3; const u = 1.4 * Math.cos(a), v = 1.4 * Math.sin(a); return [u, v * s, 4.5 + v * s]; });
    const m = table(tilted);
    expect(analyzeInteractions(m.t, m.lig, { ligandRings: [m.ring] }).filter((x) => x.type === 'pi-stack')).toHaveLength(0);
  });
});

describe('fingerprint similarity', () => {
  it('is Jaccard: shared / union', () => {
    expect(tanimoto(new Set(['a', 'b', 'c']), new Set(['b', 'c', 'd']))).toBeCloseTo(0.5);
    expect(tanimoto(new Set(), new Set())).toBe(1);
    expect(tanimoto(new Set(['a']), new Set(['b']))).toBe(0);
  });
});
