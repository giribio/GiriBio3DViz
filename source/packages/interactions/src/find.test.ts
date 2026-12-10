import { describe, expect, it } from 'vitest';
import path from 'node:path';
import type { AtomKind, AtomTable } from '@vizu/select';
import { loadTable } from '../../select/src/test-table';
import { findInteractions, interactionResidueLabel, ligandRoles, summarizeInteractions, type RoleAtom, type RoleBond } from './index';

const fixtures = path.resolve(__dirname, '../../../tests/fixtures');

// ---------------------------------------------------------------- ligand chemistry
const atom = (symbol: string, o: Partial<RoleAtom> = {}): RoleAtom => ({ symbol, charge: 0, implicitHs: 0, aromatic: false, ...o });
const bond = (a: number, b: number, order = 1): RoleBond => ({ a, b, order });

describe('ligandRoles', () => {
  it('acetic acid: both oxygens are in a negative group at pH 7, the hydroxyl is also a donor', () => {
    const r = ligandRoles([atom('C'), atom('C'), atom('O'), atom('O', { implicitHs: 1 })], [bond(0, 1), bond(1, 2, 2), bond(1, 3)]);
    expect(r[2]!.charge).toBe(-1);
    expect(r[3]!.charge).toBe(-1);
    expect(r[3]!.donor).toBe(true);
    expect(r[2]!.donor).toBe(false);
    expect(r[2]!.acceptor).toBe(true);
  });
  it('an ester oxygen is not part of a carboxylate', () => {
    const r = ligandRoles([atom('C'), atom('C'), atom('O'), atom('O'), atom('C')], [bond(0, 1), bond(1, 2, 2), bond(1, 3), bond(3, 4)]);
    expect(r.every((x) => x.charge === 0)).toBe(true);
  });
  it('an amide N is a donor but not an acceptor, and is not charged; a plain amine is a charged acceptor and donor', () => {
    const amide = ligandRoles([atom('C'), atom('C'), atom('O'), atom('N', { implicitHs: 2 })], [bond(0, 1), bond(1, 2, 2), bond(1, 3)]);
    expect(amide[3]).toMatchObject({ donor: true, acceptor: false, charge: 0 });
    const amine = ligandRoles([atom('C'), atom('C'), atom('N', { implicitHs: 2 })], [bond(0, 1), bond(1, 2)]);
    expect(amine[2]).toMatchObject({ donor: true, acceptor: true, charge: 1 });
  });
  it('pyridine-type N accepts; an aromatic NH donates; guanidine nitrogens are positive; nitro N is not', () => {
    const pyr = ligandRoles([atom('N', { aromatic: true }), atom('C', { aromatic: true }), atom('N', { aromatic: true, implicitHs: 1 })], [{ a: 0, b: 1, order: 1.5 }, { a: 1, b: 2, order: 1.5 }]);
    expect(pyr[0]).toMatchObject({ acceptor: true, donor: false });
    expect(pyr[2]).toMatchObject({ acceptor: false, donor: true });
    const g = ligandRoles([atom('C'), atom('N', { implicitHs: 2 }), atom('N', { implicitHs: 2 }), atom('N', { implicitHs: 1 }), atom('C')], [bond(0, 1, 2), bond(0, 2), bond(0, 3), bond(3, 4)]);
    expect([g[1]!.charge, g[2]!.charge, g[3]!.charge]).toEqual([1, 1, 1]);
    const nitro = ligandRoles([atom('C'), atom('N', { charge: 1 }), atom('O', { charge: -1 }), atom('O')], [bond(0, 1), bond(1, 2), bond(1, 3, 2)]);
    expect(nitro[1]!.charge).toBe(0);
  });
  it('a halogen knows the carbon it sits on', () => {
    const r = ligandRoles([atom('C'), atom('Cl')], [bond(0, 1)]);
    expect(r[1]!.halogenOf).toBe(0);
  });
});

// ---------------------------------------------------------------- real structure: CRABP-II with retinoic acid (1CBS)
describe('CRABP-II with retinoic acid (PDB 1CBS)', async () => {
  const L = await loadTable(path.join(fixtures, '1cbs.bcif'));
  const t = L.table;
  const lig = [...Array(t.n).keys()].filter((i) => t.kind[i] === 'ligand' && t.resName[i] === 'REA');
  // chemistry from the geometry: bonds under 1.85 Å, double when short
  const bonds: RoleBond[] = [];
  for (let a = 0; a < lig.length; a++) for (let b = a + 1; b < lig.length; b++) {
    const d = Math.hypot(t.x[lig[a]!]! - t.x[lig[b]!]!, t.y[lig[a]!]! - t.y[lig[b]!]!, t.z[lig[a]!]! - t.z[lig[b]!]!);
    if (d < 1.85) bonds.push({ a, b, order: d < 1.3 ? 2 : 1 });
  }
  const atoms: RoleAtom[] = lig.map((i) => atom(t.element[i]!));
  const found = findInteractions(t, lig, { atoms, bonds });
  const by = (kind: string, label: string) => found.filter((x) => x.kind === kind && interactionResidueLabel(x.residue) === label);

  it('holds the carboxylate by Arg132 as a salt bridge and a hydrogen bond (both classical)', () => {
    expect(by('salt-bridge', 'Arg132')).toHaveLength(1);
    expect(by('salt-bridge', 'Arg132')[0]!.classical).toBe(true);
    expect(by('salt-bridge', 'Arg132')[0]!.distance).toBeCloseTo(2.73, 1);
    expect(by('hydrogen-bond', 'Arg132').some((x) => Math.abs(x.distance - 2.73) < 0.05)).toBe(true);
  });
  it('finds the Tyr134 hydroxyl hydrogen bond at the measured 2.57 Å', () => {
    const hb = by('hydrogen-bond', 'Tyr134');
    expect(hb.some((x) => Math.abs(x.distance - 2.57) < 0.05)).toBe(true);
  });
  it('also finds hydrophobic contacts, one line per residue, none of them classical', () => {
    const h = found.filter((x) => x.kind === 'hydrophobic');
    expect(h.length).toBeGreaterThan(3);
    expect(new Set(h.map((x) => `${x.residue.asym}|${x.residue.resSeq}`)).size).toBe(h.length);
    expect(h.every((x) => !x.classical)).toBe(true);
  });
  it('every interaction names real atoms on both sides and its end points sit on them', () => {
    for (const x of found) {
      expect(x.ligandAtoms.every((a) => lig.includes(a))).toBe(true);
      expect(x.proteinAtoms.length).toBeGreaterThan(0);
      expect(x.ligandIdx.length).toBe(x.ligandAtoms.length);
      expect(x.ligandIdx.every((k, n) => lig[k] === x.ligandAtoms[n])).toBe(true);
      if (x.ligandAtoms.length === 1) expect(Math.hypot(x.from[0] - t.x[x.ligandAtoms[0]!]!, x.from[1] - t.y[x.ligandAtoms[0]!]!, x.from[2] - t.z[x.ligandAtoms[0]!]!)).toBeLessThan(1e-6);
      expect(Math.hypot(x.from[0] - x.to[0], x.from[1] - x.to[1], x.from[2] - x.to[2])).toBeCloseTo(x.distance, 5);
    }
  });
  it('lists the classical interactions first and summarises them', () => {
    const firstNon = found.findIndex((x) => !x.classical);
    expect(found.slice(firstNon).every((x) => !x.classical)).toBe(true);
    const s = summarizeInteractions(found);
    expect(s.classical + s.nonClassical).toBe(found.length);
    expect(s.byKind['salt-bridge']).toBe(1);
    expect(s.residues).toBeGreaterThan(5);
  });
  it('without any chemistry it still reports polar pairs (donor and acceptor assumed) but no salt bridge', () => {
    const plain = findInteractions(t, lig);
    expect(plain.some((x) => x.kind === 'hydrogen-bond')).toBe(true);
    expect(plain.some((x) => x.kind === 'salt-bridge')).toBe(false);
  });
});

// ---------------------------------------------------------------- made-up geometry for the kinds the fixture lacks
interface P { asym: string; resSeq: number; resName: string; name: string; el: string; xyz: [number, number, number]; kind?: AtomKind }
function table(ps: P[]): AtomTable {
  return {
    n: ps.length, asym: ps.map((p) => p.asym), chain: ps.map((p) => p.asym), resSeq: ps.map((p) => p.resSeq), ins: ps.map(() => ''),
    labelSeq: ps.map((p) => p.resSeq), resName: ps.map((p) => p.resName), atomName: ps.map((p) => p.name), element: ps.map((p) => p.el),
    x: ps.map((p) => p.xyz[0]), y: ps.map((p) => p.xyz[1]), z: ps.map((p) => p.xyz[2]),
    kind: ps.map((p) => p.kind ?? (p.asym === 'L' ? 'ligand' : 'polymer')), polymer: ps.map((p) => (p.asym === 'L' ? '' : 'protein')),
  };
}
const L = (name: string, el: string, xyz: [number, number, number], kind: AtomKind = 'ligand'): P => ({ asym: 'L', resSeq: 1, resName: 'LIG', name, el, xyz, kind });
const benzene = (z: number): P[] => Array.from({ length: 6 }, (_, k) => L(`C${k}`, 'C', [1.4 * Math.cos((k * Math.PI) / 3), 1.4 * Math.sin((k * Math.PI) / 3), z]));
const ringBonds = (): RoleBond[] => Array.from({ length: 6 }, (_, k) => ({ a: k, b: (k + 1) % 6, order: 1.5, aromatic: true }));
const aromaticAtoms = (n: number): RoleAtom[] => Array.from({ length: n }, () => atom('C', { aromatic: true }));
const P_ = (asym: string, seq: number, res: string, name: string, el: string, xyz: [number, number, number]): P => ({ asym, resSeq: seq, resName: res, name, el, xyz });

describe('kinds not in 1CBS, on made-up geometry', () => {
  it('halogen bond: chlorine pointing at an oxygen, only when the C-Cl...O angle is near straight', () => {
    const base = [L('C1', 'C', [0, 0, 0]), L('CL', 'Cl', [1.74, 0, 0])];
    const straight = table([...base, P_('A', 5, 'SER', 'OG', 'O', [1.74 + 3.1, 0, 0])]);
    const bent = table([...base, P_('A', 5, 'SER', 'OG', 'O', [1.74 + 3.1 * Math.cos(1.2), 3.1 * Math.sin(1.2), 0])]);
    const chem = { atoms: [atom('C'), atom('Cl')], bonds: [bond(0, 1)] };
    const a = findInteractions(straight, [0, 1], chem).filter((x) => x.kind === 'halogen-bond');
    expect(a).toHaveLength(1);
    expect(a[0]!.angle).toBeGreaterThan(170);
    expect(a[0]!.classical).toBe(false);
    expect(findInteractions(bent, [0, 1], chem).some((x) => x.kind === 'halogen-bond')).toBe(false);
  });
  it('pi-pi stacking: parallel at 3.8 Å is found, perpendicular far away is not', () => {
    const phe = (z: number): P[] => ['CG', 'CD1', 'CE1', 'CZ', 'CE2', 'CD2'].map((n, k) => P_('A', 7, 'PHE', n, 'C', [1.4 * Math.cos((k * Math.PI) / 3), 1.4 * Math.sin((k * Math.PI) / 3), z]));
    const near = table([...benzene(0), ...phe(3.8)]);
    const r = findInteractions(near, [0, 1, 2, 3, 4, 5], { atoms: aromaticAtoms(6), bonds: ringBonds(), rings: [[0, 1, 2, 3, 4, 5]] });
    const pi = r.filter((x) => x.kind === 'pi-stack');
    expect(pi).toHaveLength(1);
    expect(pi[0]).toMatchObject({ geometry: 'parallel', classical: false });
    expect(pi[0]!.distance).toBeCloseTo(3.8, 1);
    const far = table([...benzene(0), ...phe(9)]);
    expect(findInteractions(far, [0, 1, 2, 3, 4, 5], { atoms: aromaticAtoms(6), bonds: ringBonds(), rings: [[0, 1, 2, 3, 4, 5]] }).some((x) => x.kind === 'pi-stack')).toBe(false);
  });
  it('cation-pi: a lysine nitrogen over the ring, not beside it', () => {
    const over = table([...benzene(0), P_('A', 9, 'LYS', 'NZ', 'N', [0.2, 0.1, 4.6])]);
    const beside = table([...benzene(0), P_('A', 9, 'LYS', 'NZ', 'N', [4.6, 0, 0.5])]);
    const o = { atoms: aromaticAtoms(6), bonds: ringBonds(), rings: [[0, 1, 2, 3, 4, 5]] };
    const a = findInteractions(over, [0, 1, 2, 3, 4, 5], o).filter((x) => x.kind === 'cation-pi');
    expect(a).toHaveLength(1);
    expect(a[0]!.angle).toBeLessThan(30);
    expect(findInteractions(beside, [0, 1, 2, 3, 4, 5], o).some((x) => x.kind === 'cation-pi')).toBe(false);
  });
  it('metal coordination: a ligand nitrogen next to a zinc ion', () => {
    const tb = table([L('N1', 'N', [0, 0, 0]), { asym: 'Z', resSeq: 301, resName: 'ZN', name: 'ZN', el: 'Zn', xyz: [2.1, 0, 0], kind: 'ion' }]);
    const r = findInteractions(tb, [0], { atoms: [atom('N', { aromatic: true })], bonds: [] });
    const m = r.filter((x) => x.kind === 'metal');
    expect(m).toHaveLength(1);
    expect(m[0]).toMatchObject({ classical: true });
    expect(m[0]!.residue.resName).toBe('ZN');
  });
  it('two donors (an ammonium on the ligand, a protein backbone NH) do not make a hydrogen bond', () => {
    const tb = table([L('N1', 'N', [0, 0, 0]), P_('A', 3, 'GLY', 'N', 'N', [3.0, 0, 0])]);
    const r = findInteractions(tb, [0], { atoms: [atom('N', { implicitHs: 3, charge: 1 })], bonds: [] });
    expect(r.some((x) => x.kind === 'hydrogen-bond')).toBe(false);
  });
});
