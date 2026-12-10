/**
 * Protein-ligand contact analysis from coordinates alone (geometry rules, no hydrogens, no bond orders).
 *
 * This is a first-pass reading of an experimental pose, not a scoring function. What it reports and how:
 *  - polar:       ligand N/O and protein N/O heavy atoms 2.2 to 3.5 Å apart. Hydrogens are not placed, so this
 *                 says "a hydrogen bond is geometrically possible", not that one exists. `charged` is set when the
 *                 protein atom belongs to a charged side-chain group (Lys NZ, Arg guanidinium, Asp/Glu carboxylate),
 *                 which is where a salt bridge would be if the ligand group is charged too (not perceived here).
 *  - hydrophobic: ligand carbon not bonded to N/O (bonds from distance) and a protein side-chain carbon of an apolar
 *                 residue, 3.3 to 4.0 Å apart.
 *  - pi-stack:    ligand ring (given by the caller: RDKit perceives aromaticity) and a PHE/TYR/TRP/HIS ring, centroids
 *                 within 5.5 Å; "parallel" when the plane normals are within 30°, "t-shaped" when 60° or more
 *                 and the closest centroid-atom contact is under 4.5 Å.
 * Thresholds are conventional round numbers in the range used by common contact tools (e.g. PLIP, Arpeggio); they were
 * not tuned to any data set.
 */
import type { AtomTable } from '@vizu/select';

export type ContactType = 'polar' | 'hydrophobic' | 'pi-stack';

export interface ResidueKey {
  /** label_asym_id */
  asym: string;
  /** author chain id */
  chain: string;
  resSeq: number;
  ins: string;
  resName: string;
}

export interface Contact {
  type: ContactType;
  residue: ResidueKey;
  /** ligand atoms (table indices) and protein atoms involved */
  ligandAtoms: number[];
  proteinAtoms: number[];
  /** closest atom-atom distance in Å (centroid distance for pi-stack) */
  distance: number;
  /** polar contacts: the protein atom is in a charged side-chain group */
  charged?: boolean;
  /** pi-stack geometry */
  geometry?: 'parallel' | 't-shaped';
}

export interface InteractionOptions {
  /** aromatic rings of the ligand as lists of table indices (from RDKit via the caller) */
  ligandRings?: number[][];
  polarMax?: number;
  hydrophobicMax?: number;
  piMax?: number;
}

const POLAR_MIN = 2.2;
const HYDROPHOBIC_MIN = 3.3;
const AMINO = new Set(['ALA', 'ARG', 'ASN', 'ASP', 'CYS', 'GLN', 'GLU', 'GLY', 'HIS', 'ILE', 'LEU', 'LYS', 'MET', 'PHE', 'PRO', 'SER', 'THR', 'TRP', 'TYR', 'VAL']);
const APOLAR = new Set(['ALA', 'VAL', 'LEU', 'ILE', 'MET', 'PHE', 'TRP', 'PRO', 'TYR', 'CYS']);
const BACKBONE = new Set(['N', 'CA', 'C', 'O', 'OXT']);
const CHARGED: Record<string, string[]> = { LYS: ['NZ'], ARG: ['NE', 'NH1', 'NH2'], ASP: ['OD1', 'OD2'], GLU: ['OE1', 'OE2'] };
const RINGS: Record<string, string[][]> = {
  PHE: [['CG', 'CD1', 'CD2', 'CE1', 'CE2', 'CZ']],
  TYR: [['CG', 'CD1', 'CD2', 'CE1', 'CE2', 'CZ']],
  HIS: [['CG', 'ND1', 'CD2', 'CE1', 'NE2']],
  TRP: [['CG', 'CD1', 'NE1', 'CE2', 'CD2'], ['CD2', 'CE2', 'CZ2', 'CH2', 'CZ3', 'CE3']],
};

const isPolarEl = (e: string) => e === 'N' || e === 'O';

type Vec = [number, number, number];
const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: Vec) => Math.hypot(a[0], a[1], a[2]);
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

function ringGeometry(t: AtomTable, ring: number[]): { c: Vec; n: Vec } {
  const c: Vec = [0, 0, 0];
  for (const i of ring) { c[0] += t.x[i]!; c[1] += t.y[i]!; c[2] += t.z[i]!; }
  c[0] /= ring.length; c[1] /= ring.length; c[2] /= ring.length;
  // plane normal from the first three well-spread atoms of the ring (cross product of two in-plane vectors)
  const p = (i: number): Vec => [t.x[i]!, t.y[i]!, t.z[i]!];
  const a = sub(p(ring[0]!), c), b = sub(p(ring[Math.floor(ring.length / 3)]!), c);
  let n = cross(a, b);
  const len = norm(n);
  n = len > 1e-6 ? [n[0] / len, n[1] / len, n[2] / len] : [0, 0, 1];
  return { c, n };
}

/** Contacts between the ligand atoms (table indices) and the protein residues around them. */
export function analyzeInteractions(t: AtomTable, ligandAtoms: number[], opts: InteractionOptions = {}): Contact[] {
  const polarMax = opts.polarMax ?? 3.5, hydrophobicMax = opts.hydrophobicMax ?? 4.0, piMax = opts.piMax ?? 5.5;
  const reach = Math.max(polarMax, hydrophobicMax, piMax + 2);
  const lig = new Set(ligandAtoms);
  const pos = (i: number): Vec => [t.x[i]!, t.y[i]!, t.z[i]!];

  // protein atoms near the ligand (grid keeps this fast on large complexes)
  const cell = reach;
  const key = (x: number, y: number, z: number) => `${Math.floor(x / cell)},${Math.floor(y / cell)},${Math.floor(z / cell)}`;
  const grid = new Map<string, number[]>();
  for (let i = 0; i < t.n; i++) {
    if (t.kind[i] !== 'polymer' || t.polymer[i] !== 'protein' || !AMINO.has(t.resName[i]!)) continue;
    const k = key(t.x[i]!, t.y[i]!, t.z[i]!);
    (grid.get(k) ?? grid.set(k, []).get(k)!).push(i);
  }
  const near = (i: number, r: number): number[] => {
    const out: number[] = [];
    const cx = Math.floor(t.x[i]! / cell), cy = Math.floor(t.y[i]! / cell), cz = Math.floor(t.z[i]! / cell);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
      for (const j of grid.get(`${cx + dx},${cy + dy},${cz + dz}`) ?? []) {
        if (Math.hypot(t.x[i]! - t.x[j]!, t.y[i]! - t.y[j]!, t.z[i]! - t.z[j]!) <= r) out.push(j);
      }
    }
    return out;
  };
  const dist = (i: number, j: number) => Math.hypot(t.x[i]! - t.x[j]!, t.y[i]! - t.y[j]!, t.z[i]! - t.z[j]!);

  // ligand carbons bonded (by distance) to N or O are polar carbons: not hydrophobic contact points
  const polarCarbon = new Set<number>();
  for (const i of ligandAtoms) {
    if (t.element[i] !== 'C') continue;
    for (const j of ligandAtoms) if (j !== i && isPolarEl(t.element[j]!) && dist(i, j) < 1.75) { polarCarbon.add(i); break; }
  }

  const residueOf = (i: number): ResidueKey => ({ asym: t.asym[i]!, chain: t.chain[i]!, resSeq: t.resSeq[i]!, ins: t.ins[i]!, resName: t.resName[i]! });
  const rkey = (r: ResidueKey) => `${r.asym}|${r.resSeq}|${r.ins}`;
  const best = new Map<string, Contact>(); // one contact per residue per type, keeping the closest pair

  const offer = (type: ContactType, li: number, pi: number, d: number, extra: Partial<Contact> = {}) => {
    const residue = residueOf(pi);
    const k = `${type}|${rkey(residue)}`;
    const cur = best.get(k);
    if (!cur) { best.set(k, { type, residue, ligandAtoms: [li], proteinAtoms: [pi], distance: d, ...extra }); return; }
    if (!cur.ligandAtoms.includes(li)) cur.ligandAtoms.push(li);
    if (!cur.proteinAtoms.includes(pi)) cur.proteinAtoms.push(pi);
    if (d < cur.distance) { cur.distance = d; if (extra.charged !== undefined) cur.charged = extra.charged; }
  };

  for (const li of ligandAtoms) {
    const el = t.element[li]!;
    if (isPolarEl(el)) {
      for (const pj of near(li, polarMax)) {
        if (!isPolarEl(t.element[pj]!)) continue;
        const d = dist(li, pj);
        if (d < POLAR_MIN) continue;
        const charged = (CHARGED[t.resName[pj]!] ?? []).includes(t.atomName[pj]!);
        offer('polar', li, pj, d, { charged });
      }
    } else if (el === 'C' && !polarCarbon.has(li)) {
      for (const pj of near(li, hydrophobicMax)) {
        if (t.element[pj] !== 'C' || !APOLAR.has(t.resName[pj]!) || BACKBONE.has(t.atomName[pj]!)) continue;
        const d = dist(li, pj);
        if (d >= HYDROPHOBIC_MIN) offer('hydrophobic', li, pj, d);
      }
    }
  }

  // aromatic stacking
  const rings = opts.ligandRings ?? [];
  if (rings.length) {
    const residues = new Map<string, number[]>(); // residue key -> its atoms, for ring lookup
    const wanted = new Set<string>();
    for (const ring of rings) for (const li of ring) for (const pj of near(li, piMax + 3)) {
      if (RINGS[t.resName[pj]!]) wanted.add(rkey(residueOf(pj)));
    }
    if (wanted.size) {
      for (let i = 0; i < t.n; i++) {
        if (t.kind[i] !== 'polymer' || !RINGS[t.resName[i]!]) continue;
        const k = rkey(residueOf(i));
        if (wanted.has(k)) (residues.get(k) ?? residues.set(k, []).get(k)!).push(i);
      }
      for (const [, atoms] of residues) {
        const rn = t.resName[atoms[0]!]!;
        for (const names of RINGS[rn]!) {
          const ringAtoms = names.map((nm) => atoms.find((a) => t.atomName[a] === nm)).filter((a): a is number => a !== undefined);
          if (ringAtoms.length !== names.length) continue; // incomplete side chain in the structure
          const pg = ringGeometry(t, ringAtoms);
          for (const lr of rings) {
            if (lr.some((a) => !lig.has(a))) continue;
            const lg = ringGeometry(t, lr);
            const d = norm(sub(lg.c, pg.c));
            if (d > piMax) continue;
            const ang = (Math.acos(Math.min(1, Math.abs(dot(lg.n, pg.n)))) * 180) / Math.PI;
            let geometry: 'parallel' | 't-shaped' | null = null;
            if (ang <= 30) geometry = 'parallel';
            else if (ang >= 60) {
              // T-shape: an edge atom of one ring points at the face of the other
              const edge = Math.min(...lr.map((a) => norm(sub(pos(a), pg.c))), ...ringAtoms.map((a) => norm(sub(pos(a), lg.c))));
              if (edge < 4.5) geometry = 't-shaped';
            }
            if (!geometry) continue;
            const li = lr[0]!, pi = ringAtoms[0]!;
            offer('pi-stack', li, pi, d, { geometry });
            const c = best.get(`pi-stack|${rkey(residueOf(pi))}`)!;
            for (const a of lr) if (!c.ligandAtoms.includes(a)) c.ligandAtoms.push(a);
            for (const a of ringAtoms) if (!c.proteinAtoms.includes(a)) c.proteinAtoms.push(a);
          }
        }
      }
    }
  }

  return [...best.values()].sort((a, b) => a.residue.asym.localeCompare(b.residue.asym) || a.residue.resSeq - b.residue.resSeq || a.type.localeCompare(b.type));
}

/** "Arg132" style name (author numbering) */
export const residueLabel = (r: ResidueKey) => `${r.resName[0]}${r.resName.slice(1).toLowerCase()}${r.resSeq}${r.ins.trim()}`;

/** Fingerprint of a ligand's contacts: a set of "chain|resSeq|type" strings. Comparable across copies of the same ligand. */
export function fingerprint(contacts: Contact[]): Set<string> {
  return new Set(contacts.map((c) => `${c.residue.resSeq}${c.residue.ins.trim()}|${c.residue.resName}|${c.type}`));
}

/** Tanimoto (Jaccard) similarity of two fingerprints: 1 = identical contacts, 0 = nothing in common. */
export function tanimoto(a: Set<string>, b: Set<string>): number {
  if (!a.size && !b.size) return 1;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

export { pocketPdb, type PocketPdb } from './pocket-pdb';
export { ligandRoles, type AtomRole, type RoleAtom, type RoleBond } from './roles';
export { findInteractions, summarizeInteractions, interactionResidueLabel, interactionFingerprint, IS_CLASSICAL, KIND_LABEL, type Interaction, type InteractionKind, type FindOptions } from './find';
export { interactionMap, KIND_STYLE, type MapAtom, type MapBond, type MapLigand, type MapOptions, type MapResult } from './map';
export { setPngDpi, readPngDpi, dpiToPixelsPerMetre, printSize } from './png';
