import type { MolReport } from './types';

/**
 * PROTAC component splitter: E3 ligand / linker / warhead (+ E3 caps), as atom-index sets.
 *
 * Method (rules, not a trained model):
 *  1. E3 ligand = SMARTS anchor for a known recruiter (CRBN glutarimide, VHL hydroxyproline
 *     VH032-type), expanded over its ring systems plus terminal substituents.
 *  2. Walk from the E3 ligand to the topologically farthest atom (the main path).
 *  3. Warhead starts at the first aromatic-containing ring system on that path; everything
 *     before it (back to the E3 ligand) is linker. Branches that dead-end on the E3 ligand
 *     are E3 "caps" (e.g. the fluorocyclopropyl on ACBI1's VHL ligand).
 *
 * The warhead boundary is a convention, NOT ground truth: real linkers contain arylene rings
 * (e.g. benzyl-piperazine), so when the first aromatic system is a bare benzene we flag the cut
 * as ambiguous, lower `confidence`, and return the other candidate cuts in `alternatives` so a UI
 * can offer a one-click correction (spec risk #1). No POI-ligand library is used.
 */

export type SmartsMatcher = (smarts: string) => number[][];

export interface E3Pattern {
  family: 'CRBN' | 'VHL';
  name: string;
  smarts: string;
  /** include whole ring systems touched by the anchor (+ exocyclic =O/=S and terminal substituents) */
  expandRingSystems: boolean;
  /** used only when no non-fallback pattern of the same family matched; the E3 extent is approximate */
  fallback?: boolean;
}

/**
 * Patterns were revised against PROTAC-8K misses (see protac-accuracy.test.ts):
 *  - CRBN: the glutarimide C3 substituent may be N (thalidomide-type) or C (phenyl-glutarimides).
 *  - VHL: the specific VH032 pattern (thiazole-benzylamide + tert-leucine) misses many real VHL
 *    ligands (alpha-methylbenzylamides, isoxazole variants, beta-amino variants), so a generic
 *    4-hydroxyproline amide core is the fallback.
 */
export const E3_PATTERNS: E3Pattern[] = [
  { family: 'CRBN', name: 'glutarimide (thalidomide / phenyl-glutarimide)', smarts: 'O=C1CCC([#6,#7])C(=O)N1', expandRingSystems: true },
  { family: 'VHL', name: 'hydroxyproline (VH032-type)', smarts: 'Cc1ncsc1-c1ccc(CNC(=O)C2CC(O)CN2C(=O)C(N)C(C)(C)C)cc1', expandRingSystems: false },
  { family: 'VHL', name: 'hydroxyproline core (generic)', smarts: '[OH]C1CN(C(=O)[CX4])C(C1)C(=O)N[CX4]', expandRingSystems: false, fallback: true },
];

export interface SplitOptions {
  /**
   * Give the warhead any saturated ring system directly bonded to its first aromatic ring system
   * (e.g. the piperazine of a kinase-inhibitor warhead). ON by default (set false to opt out):
   * against PROTAC-8K's docked ligands it raised exact warhead agreement from 13% to 24% and
   * linker size within +-2 atoms from 17% to 29% (see PROTAC-SPLITTER-ACCURACY.md). It is a
   * convention: for some compounds (e.g. ARV-110's piperidine) common descriptions call the ring linker.
   */
  absorbSaturatedRings?: boolean;
}

/** below this many heavy atoms a CRBN/VHL ligand with a tail is a glue or recruiter, not a PROTAC (see the split) */
export const MIN_PROTAC_HEAVY_ATOMS = 36;

export type SplitStatus = 'ok' | 'no-e3' | 'e3-binder-only' | 'no-warhead' | 'unresolved';
export type PartRole = 'e3-ligand' | 'e3-cap' | 'linker' | 'warhead';

export interface SplitPart { role: PartRole; atoms: number[] }
export interface ExitVector { between: [PartRole, PartRole]; from: number; to: number }
export interface LinkerStats {
  heavyAtoms: number;
  /** bonds on the path from the last E3 atom to the first warhead atom */
  bondsBetweenLigands: number;
  hasRing: boolean;
  classification: 'peg' | 'alkyl' | 'cyclic' | 'mixed';
}
export interface AlternativeCut { description: string; linkerHeavyAtoms: number }

export interface ProtacSplit {
  status: SplitStatus;
  /** 0..1; heuristic, see class doc. 0 when not split. */
  confidence: number;
  e3?: { family: E3Pattern['family']; pattern: string };
  parts: SplitPart[];
  exitVectors: ExitVector[];
  linker?: LinkerStats;
  alternatives: AlternativeCut[];
  notes: string[];
}

const empty = (status: SplitStatus, note: string): ProtacSplit => ({ status, confidence: 0, parts: [], exitVectors: [], alternatives: [], notes: [note] });

export function splitProtac(mol: MolReport, match: SmartsMatcher, opts: SplitOptions = {}): ProtacSplit {
  if (!mol.valid) return empty('unresolved', 'invalid molecule');
  const n = mol.atoms.length;
  const adj: number[][] = Array.from({ length: n }, () => []);
  for (const b of mol.bonds) { adj[b.a]!.push(b.b); adj[b.b]!.push(b.a); }
  const bondOrder = new Map(mol.bonds.map((b) => [key(b.a, b.b), b]));

  // ---- ring systems (rings sharing atoms are one system) ----
  const sysOf = new Array<number>(n).fill(-1);
  const sysAtoms: number[][] = [];
  {
    const parent = mol.rings.map((_, i) => i);
    const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x]!)));
    const owner = new Map<number, number>();
    mol.rings.forEach((r, i) => r.forEach((a) => {
      if (owner.has(a)) parent[find(i)] = find(owner.get(a)!); else owner.set(a, i);
    }));
    const byRoot = new Map<number, Set<number>>();
    mol.rings.forEach((r, i) => { const s = byRoot.get(find(i)) ?? new Set<number>(); r.forEach((a) => s.add(a)); byRoot.set(find(i), s); });
    for (const s of byRoot.values()) { const id = sysAtoms.length; sysAtoms.push([...s]); s.forEach((a) => (sysOf[a] = id)); }
  }
  const sysAromatic = sysAtoms.map((as) => as.some((a) => mol.atoms[a]!.aromatic));

  // ---- 1. E3 ligand ----
  const found: { p: E3Pattern; atoms: number[] }[] = [];
  for (const p of E3_PATTERNS) for (const m of match(p.smarts)) found.push({ p, atoms: m });
  // a fallback pattern only counts when its family has no specific match
  const specific = new Set(found.filter((f) => !f.p.fallback).map((f) => f.p.family));
  for (let i = found.length - 1; i >= 0; i--) if (found[i]!.p.fallback && specific.has(found[i]!.p.family)) found.splice(i, 1);
  if (!found.length) return empty('no-e3', 'No known E3-ligase ligand (CRBN glutarimide, VHL hydroxyproline) found.');

  const first = found[0]!;
  const notes: string[] = [];
  let confidence = 0.9;
  if (first.p.fallback) {
    confidence -= 0.15;
    notes.push(`E3 ligand recognised by a generic ${first.p.family} core only; its extent is approximate (side groups are treated as caps).`);
  }
  const distinctE3 = new Set(found.map((f) => f.p.family));
  if (found.length > 1) {
    confidence -= 0.3;
    notes.push(distinctE3.size > 1 ? 'Ligands for more than one E3 family matched; using the first.' : `${found.length} copies of the ${first.p.family} ligand matched; using the first (possible homo-PROTAC).`);
  }

  const e3 = new Set<number>(first.atoms);
  if (first.p.expandRingSystems) {
    for (const a of [...e3]) if (sysOf[a]! >= 0) sysAtoms[sysOf[a]!]!.forEach((x) => e3.add(x));
    for (const a of [...e3]) {
      for (const nb of adj[a]!) {
        if (e3.has(nb)) continue;
        const bo = bondOrder.get(key(a, nb))!.order;
        const hetero = mol.atoms[nb]!.element === 8 || mol.atoms[nb]!.element === 16;
        if ((bo === 2 && hetero) || adj[nb]!.length === 1) e3.add(nb); // =O/=S and terminal groups (F, Cl, CH3...)
      }
    }
  }

  // A degrader is a bifunctional molecule: an E3 ligand, a linker AND a target ligand. Molecules this small are
  // recruiters or molecular glues (CC-885: 31 heavy atoms, CC-90009: 32), whose "tail" is part of how they bind, not a
  // linker. Measured on PROTAC-8K (6117 unique structures): 21 (0.34%) have fewer than 36 heavy atoms, the 1st percentile
  // is 43. See PROTAC-SPLITTER-ACCURACY.md.
  const heavy = mol.atoms.filter((a) => a.element > 1).length;
  if (heavy < MIN_PROTAC_HEAVY_ATOMS) {
    return { ...empty('e3-binder-only', `${first.p.family} ligand with ${heavy} heavy atoms: too small to be a PROTAC (fewer than ${MIN_PROTAC_HEAVY_ATOMS}); treated as a recruiter or molecular glue and not split into linker and warhead.`), e3: { family: first.p.family, pattern: first.p.name }, parts: [{ role: 'e3-ligand', atoms: sorted(e3) }] };
  }

  // ---- 2. main path away from the E3 ligand ----
  const dist = new Array<number>(n).fill(-1);
  const prev = new Array<number>(n).fill(-1);
  const queue: number[] = [];
  for (const a of e3) for (const nb of adj[a]!) if (!e3.has(nb) && dist[nb] === -1) { dist[nb] = 1; prev[nb] = a; queue.push(nb); }
  for (let qi = 0; qi < queue.length; qi++) {
    const a = queue[qi]!;
    for (const nb of adj[a]!) if (!e3.has(nb) && dist[nb] === -1) { dist[nb] = dist[a]! + 1; prev[nb] = a; queue.push(nb); }
  }
  if (!queue.length) return { ...empty('e3-binder-only', `${first.p.family} ligand only: nothing attached beyond it (monovalent binder or glue, not a PROTAC).`), e3: { family: first.p.family, pattern: first.p.name }, parts: [{ role: 'e3-ligand', atoms: sorted(e3) }] };

  let far = queue[0]!;
  for (const a of queue) if (dist[a]! > dist[far]!) far = a;
  const path: number[] = [];
  for (let a = far; !e3.has(a); a = prev[a]!) path.unshift(a);
  const e3Exit = prev[path[0]!]!;

  // ---- 3. warhead start: first aromatic ring system on the path ----
  const starts: number[] = []; // indices into `path`
  const seenSys = new Set<number>();
  path.forEach((a, i) => {
    const s = sysOf[a]!;
    if (s >= 0 && sysAromatic[s] && !seenSys.has(s)) { seenSys.add(s); starts.push(i); }
  });
  if (!starts.length) {
    return { status: 'no-warhead', confidence: 0, e3: { family: first.p.family, pattern: first.p.name }, parts: [{ role: 'e3-ligand', atoms: sorted(e3) }], exitVectors: [], alternatives: [], notes: [...notes, 'E3 ligand plus a non-aromatic tail: no warhead found (linker-only building block?).'] };
  }

  const cutAt = (i: number) => {
    const wFrom = path[i]!;
    const wPrev = i === 0 ? e3Exit : path[i - 1]!;
    const warhead = new Set<number>([wFrom]);
    const stack = [wFrom];
    while (stack.length) {
      const a = stack.pop()!;
      for (const nb of adj[a]!) {
        if (e3.has(nb) || warhead.has(nb)) continue;
        if (a === wFrom && nb === wPrev) continue; // the cut bond
        warhead.add(nb); stack.push(nb);
      }
    }
    return { wFrom, wPrev, warhead };
  };

  // Optionally pull a saturated ring system that is directly bonded to the warhead's aromatic
  // system (consecutive path atoms, all in non-aromatic ring systems) into the warhead.
  let cutIndex = starts[0]!;
  if (opts.absorbSaturatedRings !== false) {
    let j = cutIndex;
    while (j > 0) {
      const s = sysOf[path[j - 1]!]!;
      if (s < 0 || sysAromatic[s]) break;
      j--;
    }
    if (j < cutIndex) { cutIndex = j; notes.push('Saturated ring(s) directly bonded to the aromatic warhead core were assigned to the warhead.'); }
  }
  const primary = cutAt(cutIndex);
  if (primary.warhead.has(path[0]!) && cutIndex !== 0) {
    return { ...empty('unresolved', 'Warhead and E3 ligand are joined through a ring path (macrocycle); no clean cut.'), e3: { family: first.p.family, pattern: first.p.name }, parts: [{ role: 'e3-ligand', atoms: sorted(e3) }] };
  }

  const linker = new Set<number>();
  const caps = new Set<number>();
  {
    // every non-E3, non-warhead atom: linker if connected to the path start, else cap
    const rest = new Set<number>();
    for (let a = 0; a < n; a++) if (!e3.has(a) && !primary.warhead.has(a)) rest.add(a);
    const seen = new Set<number>();
    for (const s of rest) {
      if (seen.has(s)) continue;
      const comp: number[] = []; const st = [s]; seen.add(s);
      while (st.length) { const a = st.pop()!; comp.push(a); for (const nb of adj[a]!) if (rest.has(nb) && !seen.has(nb)) { seen.add(nb); st.push(nb); } }
      const target = cutIndex !== 0 && comp.includes(path[0]!) ? linker : caps;
      for (const a of comp) target.add(a);
    }
  }

  // ---- confidence / ambiguity ----
  const sys0 = sysOf[path[starts[0]!]!]!; // the aromatic system that triggered the cut
  const simpleBenzene = sys0 >= 0 && sysAtoms[sys0]!.length === 6 && sysAtoms[sys0]!.every((a) => mol.atoms[a]!.aromatic && mol.atoms[a]!.element === 6);
  const alternatives: AlternativeCut[] = starts.slice(1).map((i) => ({
    description: `Start the warhead at the next aromatic ring system on the path (path position ${i + 1}).`,
    linkerHeavyAtoms: n - e3.size - caps.size - cutAt(i).warhead.size,
  }));
  if (simpleBenzene && alternatives.length) {
    confidence -= 0.4;
    notes.push('The first aromatic ring on the path is a bare benzene, which is often part of the linker (e.g. benzyl-piperazine) or of the warhead. Boundary is ambiguous; see alternatives.');
  } else if (alternatives.length) {
    notes.push('Further aromatic ring systems follow on the path; the warhead is taken to start at the first one.');
  }
  notes.push('Warhead boundary is a heuristic convention (first aromatic ring system), not matched against a POI-ligand library.');
  if (caps.size) notes.push(`${caps.size} atom(s) on branches that dead-end at the E3 ligand were assigned to it as caps.`);

  // ---- stats ----
  const L = [...linker];
  const etherO = L.filter((a) => mol.atoms[a]!.element === 8 && adj[a]!.length === 2 && adj[a]!.every((nb) => !mol.atoms[nb]!.aromatic && bondOrder.get(key(a, nb))!.order === 1)).length;
  const hasRing = L.some((a) => sysOf[a]! >= 0);
  const classification: LinkerStats['classification'] = hasRing ? 'cyclic' : etherO >= 2 ? 'peg' : etherO === 0 ? 'alkyl' : 'mixed';

  const parts: SplitPart[] = [
    { role: 'e3-ligand', atoms: sorted(e3) },
    ...(caps.size ? [{ role: 'e3-cap' as const, atoms: sorted(caps) }] : []),
    { role: 'linker', atoms: sorted(linker) },
    { role: 'warhead', atoms: sorted(primary.warhead) },
  ];
  const exitVectors: ExitVector[] = cutIndex === 0
    ? [{ between: ['e3-ligand', 'warhead'], from: e3Exit, to: path[0]! }]
    : [
        { between: ['e3-ligand', 'linker'], from: e3Exit, to: path[0]! },
        { between: ['linker', 'warhead'], from: primary.wPrev, to: primary.wFrom },
      ];

  return {
    status: 'ok',
    confidence: Math.max(0.05, Math.round(confidence * 100) / 100),
    e3: { family: first.p.family, pattern: first.p.name },
    parts, exitVectors,
    linker: { heavyAtoms: linker.size, bondsBetweenLigands: cutIndex + 1, hasRing, classification },
    alternatives, notes,
  };
}

const key = (a: number, b: number) => (a < b ? `${a}-${b}` : `${b}-${a}`);
const sorted = (s: Iterable<number>) => [...s].sort((a, b) => a - b);
