/**
 * Protein-ligand interactions with their kind and the exact atoms involved, from coordinates and the ligand's chemistry.
 *
 * Classical (strong, directional or ionic):   hydrogen bond, salt bridge, metal coordination.
 * Non-classical (weaker, dispersion-like):    hydrophobic contact, pi-pi stacking, cation-pi, halogen bond.
 *
 * It reads one pose; it is not a scoring function. Hydrogens are not placed, so a "hydrogen bond" is a donor/acceptor pair of
 * heavy atoms 2.5 to 3.5 Å apart that are chemically able to give and take a hydrogen: the angle is not checked. C-H...O
 * contacts, water-mediated bridges and amide-pi stacking are not looked for. Distances and angles are conventional round
 * numbers in the range used by PLIP and Arpeggio; they were not tuned to any data set.
 */
import type { AtomTable } from '@vizu/select';
import { ligandRoles, type AtomRole, type RoleAtom, type RoleBond } from './roles';
import type { ResidueKey } from './index';

export type InteractionKind = 'hydrogen-bond' | 'salt-bridge' | 'metal' | 'hydrophobic' | 'pi-stack' | 'cation-pi' | 'halogen-bond';

/** classical: hydrogen bond, salt bridge, metal coordination; everything else is non-classical */
export const IS_CLASSICAL: Record<InteractionKind, boolean> = {
  'hydrogen-bond': true, 'salt-bridge': true, metal: true,
  hydrophobic: false, 'pi-stack': false, 'cation-pi': false, 'halogen-bond': false,
};

export const KIND_LABEL: Record<InteractionKind, string> = {
  'hydrogen-bond': 'Hydrogen bond', 'salt-bridge': 'Salt bridge', metal: 'Metal coordination',
  hydrophobic: 'Hydrophobic contact', 'pi-stack': 'π–π stacking', 'cation-pi': 'Cation–π', 'halogen-bond': 'Halogen bond',
};

export interface Interaction {
  kind: InteractionKind;
  classical: boolean;
  /** the protein residue (or the metal ion, for metal coordination) */
  residue: ResidueKey;
  /** atom-table indices on each side; for rings and charged groups, all atoms of the group */
  ligandAtoms: number[];
  proteinAtoms: number[];
  /** positions in the `ligandAtoms` argument that the interaction starts from (for placing it in a 2D drawing) */
  ligandIdx: number[];
  /** Å between the two atoms (ring centres for rings) */
  distance: number;
  /** degrees, where the kind has an angle (halogen bond, cation-pi) */
  angle?: number;
  geometry?: 'parallel' | 't-shaped';
  /** end points for a line in 3D: [ligand side, protein side] */
  from: [number, number, number];
  to: [number, number, number];
}

export interface FindOptions {
  /** per ligand atom (same order as the `ligandAtoms` argument): symbol, formal charge, implicit hydrogens, aromatic */
  atoms?: RoleAtom[];
  /** bonds between ligand atoms, as positions in the `ligandAtoms` argument */
  bonds?: RoleBond[];
  /** aromatic rings of the ligand as positions in the `ligandAtoms` argument */
  rings?: number[][];
}

type Vec = [number, number, number];
const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: Vec) => Math.hypot(a[0], a[1], a[2]);
const deg = (r: number) => (r * 180) / Math.PI;
const angleBetween = (a: Vec, b: Vec) => deg(Math.acos(Math.max(-1, Math.min(1, dot(a, b) / (len(a) * len(b) || 1)))));

const AMINO = new Set(['ALA', 'ARG', 'ASN', 'ASP', 'CYS', 'GLN', 'GLU', 'GLY', 'HIS', 'ILE', 'LEU', 'LYS', 'MET', 'PHE', 'PRO', 'SER', 'THR', 'TRP', 'TYR', 'VAL']);
const APOLAR = new Set(['ALA', 'VAL', 'LEU', 'ILE', 'MET', 'PHE', 'TRP', 'PRO', 'TYR', 'CYS']);
const BACKBONE = new Set(['N', 'CA', 'C', 'O', 'OXT']);
const METALS = new Set(['ZN', 'MG', 'MN', 'FE', 'FE2', 'CA', 'CU', 'CU1', 'CO', 'NI', 'CD', 'HG', 'NA', 'K', 'MO']);
const RINGS: Record<string, string[][]> = {
  PHE: [['CG', 'CD1', 'CD2', 'CE1', 'CE2', 'CZ']],
  TYR: [['CG', 'CD1', 'CD2', 'CE1', 'CE2', 'CZ']],
  HIS: [['CG', 'ND1', 'CD2', 'CE1', 'NE2']],
  TRP: [['CG', 'CD1', 'NE1', 'CE2', 'CD2'], ['CD2', 'CE2', 'CZ2', 'CH2', 'CZ3', 'CE3']],
};
/** protein side-chain atoms that donate / accept a hydrogen bond, and the charge of their group */
const PROT: Record<string, { d?: string[]; a?: string[]; pos?: string[]; neg?: string[]; cation?: string }> = {
  SER: { d: ['OG'], a: ['OG'] }, THR: { d: ['OG1'], a: ['OG1'] }, TYR: { d: ['OH'], a: ['OH'] },
  ASN: { d: ['ND2'], a: ['OD1'] }, GLN: { d: ['NE2'], a: ['OE1'] },
  HIS: { d: ['ND1', 'NE2'], a: ['ND1', 'NE2'] }, TRP: { d: ['NE1'] },
  LYS: { d: ['NZ'], pos: ['NZ'], cation: 'NZ' }, ARG: { d: ['NE', 'NH1', 'NH2'], pos: ['NE', 'NH1', 'NH2'], cation: 'CZ' },
  ASP: { a: ['OD1', 'OD2'], neg: ['OD1', 'OD2'] }, GLU: { a: ['OE1', 'OE2'], neg: ['OE1', 'OE2'] },
};

const HB_MIN = 2.5, HB_MAX = 3.5;
const SALT_MAX = 4.0;
const METAL_MAX = 2.8;
const HYD_MIN = 3.3, HYD_MAX = 4.0;
const PI_MAX = 5.5;
const CATION_PI_MAX = 6.0, CATION_PI_ANGLE = 30;
const HALOGEN_MAX = 3.5, HALOGEN_MIN_ANGLE = 140;

function centroid(t: AtomTable, atoms: number[]): Vec {
  const c: Vec = [0, 0, 0];
  for (const i of atoms) { c[0] += t.x[i]!; c[1] += t.y[i]!; c[2] += t.z[i]!; }
  return [c[0] / atoms.length, c[1] / atoms.length, c[2] / atoms.length];
}
function ringNormal(t: AtomTable, ring: number[], c: Vec): Vec {
  const p = (i: number): Vec => [t.x[i]!, t.y[i]!, t.z[i]!];
  const n = cross(sub(p(ring[0]!), c), sub(p(ring[Math.floor(ring.length / 3)]!), c));
  const l = len(n);
  return l > 1e-6 ? [n[0] / l, n[1] / l, n[2] / l] : [0, 0, 1];
}

export function findInteractions(t: AtomTable, ligandAtoms: number[], opts: FindOptions = {}): Interaction[] {
  const pos = (i: number): Vec => [t.x[i]!, t.y[i]!, t.z[i]!];
  const dist = (i: number, j: number) => len(sub(pos(i), pos(j)));
  const lig = new Set(ligandAtoms);
  const roles: AtomRole[] | null = opts.atoms && opts.bonds ? ligandRoles(opts.atoms, opts.bonds) : null;
  const rings = (opts.rings ?? []).filter((r) => r.length >= 5);

  // grid over every atom that can touch the ligand (protein + metal ions)
  const cell = 7;
  const key = (x: number, y: number, z: number) => `${Math.floor(x / cell)},${Math.floor(y / cell)},${Math.floor(z / cell)}`;
  const grid = new Map<string, number[]>();
  const isMetal = (i: number) => t.kind[i] !== 'polymer' && !lig.has(i) && METALS.has(t.resName[i]!) && t.kind[i] !== 'water';
  for (let i = 0; i < t.n; i++) {
    const protein = t.kind[i] === 'polymer' && t.polymer[i] === 'protein' && AMINO.has(t.resName[i]!);
    if (!protein && !isMetal(i)) continue;
    const k = key(t.x[i]!, t.y[i]!, t.z[i]!);
    (grid.get(k) ?? grid.set(k, []).get(k)!).push(i);
  }
  const near = (p: Vec, r: number): number[] => {
    const out: number[] = [];
    const cx = Math.floor(p[0] / cell), cy = Math.floor(p[1] / cell), cz = Math.floor(p[2] / cell);
    const reach = Math.ceil(r / cell);
    for (let dx = -reach; dx <= reach; dx++) for (let dy = -reach; dy <= reach; dy++) for (let dz = -reach; dz <= reach; dz++) {
      for (const j of grid.get(`${cx + dx},${cy + dy},${cz + dz}`) ?? []) if (len(sub(pos(j), p)) <= r) out.push(j);
    }
    return out;
  };
  const residueOf = (i: number): ResidueKey => ({ asym: t.asym[i]!, chain: t.chain[i]!, resSeq: t.resSeq[i]!, ins: t.ins[i]!, resName: t.resName[i]! });
  const rkey = (i: number) => `${t.asym[i]}|${t.resSeq[i]}|${t.ins[i]}`;
  const out: Interaction[] = [];
  const add = (x: Omit<Interaction, 'classical'>) => out.push({ ...x, classical: IS_CLASSICAL[x.kind] });
  const protRole = (j: number) => { const e = PROT[t.resName[j]!]; const nm = t.atomName[j]!; const bb = t.resName[j] !== 'PRO' && nm === 'N';
    return {
      donor: bb || !!e?.d?.includes(nm),
      acceptor: nm === 'O' || nm === 'OXT' || !!e?.a?.includes(nm),
      charge: (e?.pos?.includes(nm) ? 1 : e?.neg?.includes(nm) || nm === 'OXT' ? -1 : 0) as -1 | 0 | 1,
    }; };

  // ---- per ligand atom: hydrogen bonds, salt bridges, halogen bonds, metal coordination, hydrophobic contacts
  const polarCarbon = new Set<number>();
  ligandAtoms.forEach((li, k) => {
    if (t.element[li] !== 'C') return;
    ligandAtoms.forEach((lj, m) => { if (m !== k && (t.element[lj] === 'N' || t.element[lj] === 'O' || t.element[lj] === 'F' || t.element[lj] === 'Cl') && dist(li, lj) < 1.75) polarCarbon.add(li); });
  });
  const hydroBest = new Map<string, Interaction>(); // one hydrophobic line per residue: the closest carbon pair
  const saltBest = new Map<string, Interaction>(); // one salt bridge per residue and ligand group: the closest pair

  ligandAtoms.forEach((li, k) => {
    const el = t.element[li]!;
    const lp = pos(li);
    const role = roles?.[k];
    const donor = role ? role.donor : el === 'N' || el === 'O';
    const acceptor = role ? role.acceptor : el === 'N' || el === 'O';
    for (const pj of near(lp, Math.max(HYD_MAX, HALOGEN_MAX, METAL_MAX, SALT_MAX, HB_MAX))) {
      const d = dist(li, pj);
      const pe = t.element[pj]!;
      if (isMetal(pj)) {
        if ((el === 'N' || el === 'O' || el === 'S') && d <= METAL_MAX) {
          add({ kind: 'metal', residue: residueOf(pj), ligandAtoms: [li], proteinAtoms: [pj], ligandIdx: [k], distance: d, from: lp, to: pos(pj) });
        }
        continue;
      }
      const pr = protRole(pj);
      // hydrogen bond
      if ((el === 'N' || el === 'O') && (pe === 'N' || pe === 'O') && d >= HB_MIN && d <= HB_MAX && ((donor && pr.acceptor) || (acceptor && pr.donor))) {
        add({ kind: 'hydrogen-bond', residue: residueOf(pj), ligandAtoms: [li], proteinAtoms: [pj], ligandIdx: [k], distance: d, from: lp, to: pos(pj) });
      }
      // salt bridge: oppositely charged groups (closest pair per residue and ligand group)
      if (role && role.charge !== 0 && pr.charge !== 0 && role.charge !== pr.charge && d <= SALT_MAX) {
        const gk = `${rkey(pj)}|${role.neighbors[0] ?? k}|${role.charge}`; // the group is named by the atom it hangs from
        const cur = saltBest.get(gk);
        if (!cur || d < cur.distance) {
          saltBest.set(gk, { kind: 'salt-bridge', classical: true, residue: residueOf(pj), ligandAtoms: [li], proteinAtoms: [pj], ligandIdx: [k], distance: d, from: lp, to: pos(pj) });
        }
      }
      // halogen bond: C-X...A, pointing along the C-X bond
      if (role?.halogenOf !== undefined && d <= HALOGEN_MAX && d >= 2.6 && (pe === 'O' || pe === 'N' || (pe === 'S' && !BACKBONE.has(t.atomName[pj]!)))) {
        const c = ligandAtoms[role.halogenOf]!;
        const ang = angleBetween(sub(pos(c), lp), sub(pos(pj), lp)); // C-X...A: 180 degrees is straight along the bond
        if (ang >= HALOGEN_MIN_ANGLE) {
          add({ kind: 'halogen-bond', residue: residueOf(pj), ligandAtoms: [li], proteinAtoms: [pj], ligandIdx: [k], distance: d, angle: ang, from: lp, to: pos(pj) });
        }
      }
      // hydrophobic contact: apolar ligand carbon with an apolar side-chain carbon
      if (el === 'C' && !polarCarbon.has(li) && pe === 'C' && APOLAR.has(t.resName[pj]!) && !BACKBONE.has(t.atomName[pj]!) && d >= HYD_MIN && d <= HYD_MAX) {
        const rk = rkey(pj);
        const cur = hydroBest.get(rk);
        if (!cur || d < cur.distance) hydroBest.set(rk, { kind: 'hydrophobic', classical: false, residue: residueOf(pj), ligandAtoms: [li], proteinAtoms: [pj], ligandIdx: [k], distance: d, from: lp, to: pos(pj) });
      }
    }
  });
  out.push(...saltBest.values(), ...hydroBest.values());

  // ---- rings: stacking, and cation-pi in both directions
  const residueAtoms = new Map<string, number[]>();
  const wantResidues = (p: Vec, r: number) => { for (const j of near(p, r)) if (t.kind[j] === 'polymer') residueAtoms.set(rkey(j), []); };
  for (const ring of rings) wantResidues(centroid(t, ring.map((k) => ligandAtoms[k]!)), PI_MAX + 5);
  if (residueAtoms.size || roles) {
    for (let i = 0; i < t.n; i++) {
      if (t.kind[i] !== 'polymer' || t.polymer[i] !== 'protein') continue;
      const k = rkey(i);
      const list = residueAtoms.get(k);
      if (list) list.push(i);
    }
  }
  const cationsOnProtein = (list: number[]): number | null => {
    const rn = t.resName[list[0]!]!;
    const nm = PROT[rn]?.cation;
    if (!nm) return null;
    const a = list.find((x) => t.atomName[x] === nm);
    return a === undefined ? null : a;
  };
  const piBest = new Map<string, Interaction>();
  const cpBest = new Map<string, Interaction>();
  for (const [rk, atoms] of residueAtoms) {
    const rn = t.resName[atoms[0]!]!;
    const cat = cationsOnProtein(atoms);
    for (const lr of rings) {
      const lAtoms = lr.map((k) => ligandAtoms[k]!);
      const lc = centroid(t, lAtoms);
      const ln = ringNormal(t, lAtoms, lc);
      // aromatic residue ring: stacking, and a ligand cation over it
      for (const names of RINGS[rn] ?? []) {
        const rAtoms = names.map((nm) => atoms.find((a) => t.atomName[a] === nm)).filter((a): a is number => a !== undefined);
        if (rAtoms.length !== names.length) continue;
        const pc = centroid(t, rAtoms);
        const pn = ringNormal(t, rAtoms, pc);
        const d = len(sub(lc, pc));
        if (d > PI_MAX) continue;
        const ang = deg(Math.acos(Math.min(1, Math.abs(dot(ln, pn)))));
        let geometry: 'parallel' | 't-shaped' | null = null;
        if (ang <= 30) geometry = 'parallel';
        else if (ang >= 60) {
          const edge = Math.min(...lAtoms.map((a) => len(sub(pos(a), pc))), ...rAtoms.map((a) => len(sub(pos(a), lc))));
          if (edge < 4.5) geometry = 't-shaped';
        }
        if (!geometry) continue;
        const kk = `${rk}|${rAtoms[0]}`;
        const cur = piBest.get(kk);
        if (!cur || d < cur.distance) piBest.set(kk, { kind: 'pi-stack', classical: false, residue: residueOf(atoms[0]!), ligandAtoms: lAtoms, proteinAtoms: rAtoms, ligandIdx: lr, distance: d, geometry, from: lc, to: pc });
      }
      // protein cation (Lys NZ, Arg CZ) over the ligand ring
      if (cat !== null) {
        const cp = pos(cat);
        const v = sub(cp, lc);
        const d = len(v);
        if (d <= CATION_PI_MAX) {
          const ang = Math.min(angleBetween(v, ln), 180 - angleBetween(v, ln));
          if (ang <= CATION_PI_ANGLE) {
            const kk = `${rk}|${lr[0]}`;
            const cur = cpBest.get(kk);
            if (!cur || d < cur.distance) cpBest.set(kk, { kind: 'cation-pi', classical: false, residue: residueOf(atoms[0]!), ligandAtoms: lAtoms, proteinAtoms: [cat], ligandIdx: lr, distance: d, angle: ang, from: lc, to: cp });
          }
        }
      }
    }
    // a ligand cation over a protein aromatic ring
    if (roles && RINGS[rn]) {
      for (const names of RINGS[rn]!) {
        const rAtoms = names.map((nm) => atoms.find((a) => t.atomName[a] === nm)).filter((a): a is number => a !== undefined);
        if (rAtoms.length !== names.length) continue;
        const pc = centroid(t, rAtoms);
        const pn = ringNormal(t, rAtoms, pc);
        ligandAtoms.forEach((li, k) => {
          if (roles[k]!.charge !== 1 || t.element[li] !== 'N') return;
          const v = sub(pos(li), pc);
          const d = len(v);
          if (d > CATION_PI_MAX) return;
          const ang = Math.min(angleBetween(v, pn), 180 - angleBetween(v, pn));
          if (ang > CATION_PI_ANGLE) return;
          const kk = `${rk}|${rAtoms[0]}|lig`;
          const cur = cpBest.get(kk);
          if (!cur || d < cur.distance) cpBest.set(kk, { kind: 'cation-pi', classical: false, residue: residueOf(atoms[0]!), ligandAtoms: [li], proteinAtoms: rAtoms, ligandIdx: [k], distance: d, angle: ang, from: pos(li), to: pc });
        });
      }
    }
  }
  out.push(...piBest.values(), ...cpBest.values());

  const order: InteractionKind[] = ['hydrogen-bond', 'salt-bridge', 'metal', 'halogen-bond', 'cation-pi', 'pi-stack', 'hydrophobic'];
  return out.sort((a, b) => Number(b.classical) - Number(a.classical) || order.indexOf(a.kind) - order.indexOf(b.kind)
    || a.residue.asym.localeCompare(b.residue.asym) || a.residue.resSeq - b.residue.resSeq || a.distance - b.distance);
}

/** counts per kind, and how many residues are involved */
export function summarizeInteractions(list: Interaction[]): { byKind: Record<InteractionKind, number>; classical: number; nonClassical: number; residues: number } {
  const byKind = Object.fromEntries((Object.keys(IS_CLASSICAL) as InteractionKind[]).map((k) => [k, 0])) as Record<InteractionKind, number>;
  const res = new Set<string>();
  for (const x of list) { byKind[x.kind]++; res.add(`${x.residue.asym}|${x.residue.resSeq}|${x.residue.ins}`); }
  const classical = list.filter((x) => x.classical).length;
  return { byKind, classical, nonClassical: list.length - classical, residues: res.size };
}

/** A set of "residue number + name | kind" strings, comparable between copies of the same ligand (see tanimoto). */
export function interactionFingerprint(list: Interaction[]): Set<string> {
  return new Set(list.map((x) => `${x.residue.resSeq}${x.residue.ins.trim()}|${x.residue.resName}|${x.kind}`));
}

/** "Arg132" style name (author numbering) */
export const interactionResidueLabel = (r: ResidueKey) => `${r.resName[0]}${r.resName.slice(1).toLowerCase()}${r.resSeq}${r.ins.trim()}`;
