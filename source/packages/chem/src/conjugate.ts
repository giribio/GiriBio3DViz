import type { MolReport } from './types';

/**
 * Drug-linker splitter for antibody-drug conjugates (ADC) and other payload conjugates (PDC): which atoms are the
 * cytotoxic payload, which are a cleavable trigger, which are the conjugation handle, and which are plain spacer.
 *
 * Method (rules, not a model), the same style as the PROTAC splitter:
 *  1. The PAYLOAD is found by a SMARTS anchor for a known cytotoxin family (auristatin, maytansinoid, camptothecin,
 *     enediyne). Only these four families are known; any other payload comes back as "no payload".
 *  2. Linker MOTIFS are found by SMARTS: conjugation handles (maleimide, succinimide, thiosuccinimide, free thiol)
 *     and cleavable triggers (val-cit, GGFG, p-aminobenzyl carbamate, disulfide, acylhydrazone, aminal).
 *  3. The payload is everything reachable from its anchor WITHOUT crossing a motif atom (so MMAE is 52 atoms inside
 *     vedotin, the same as free MMAE). Everything else that is not a motif is SPACER.
 * The cut at a motif is a convention for display, not the chemistry of release (e.g. after PAB self-immolation the
 * released payload is the amine itself; here the carbamate carbonyl is counted with the cleavable part).
 */

export type SmartsMatcher = (smarts: string) => number[][];

export type PayloadFamily = 'auristatin' | 'maytansinoid' | 'camptothecin' | 'enediyne';
export type ConjugateRole = 'payload' | 'cleavable' | 'handle' | 'spacer';
export type ConjugateStatus = 'ok' | 'payload-only' | 'no-payload';

export interface ConjugatePart { role: ConjugateRole; atoms: number[]; /** what it is, e.g. "val-cit", "maleimide" */ label?: string }
export interface ConjugateSplit {
  status: ConjugateStatus;
  payload?: { family: PayloadFamily; pattern: string };
  parts: ConjugatePart[];
  notes: string[];
}

interface Motif { label: string; role: 'handle' | 'cleavable'; smarts: string; /** indices (in SMARTS atom order) NOT taken as part of the motif */ drop?: number[] }

/**
 * Where a payload's own scaffold ends and its linker begins: an acyl group on the payload's N-terminus (auristatin),
 * on the N-methylalanine (maytansinoid) or on the ring amine (camptothecin). `cut` lists the SMARTS atoms that start
 * the linker side. The short natural acyl of maytansine (acetyl) is part of the drug, so the maytansinoid cut needs
 * an acyl chain of three or more atoms; free payloads (no acyl on that nitrogen) have no cut at all.
 */
export const PAYLOADS: { family: PayloadFamily; name: string; smarts: string; cut?: { smarts: string; atoms: number[] } }[] = [
  { family: 'auristatin', name: 'dolaisoleuine-dolaproine core (MMAE, MMAF)', smarts: 'CCC(C)C(N(C)C=O)C(OC)CC(=O)N1CCCC1C(OC)C(C)C(=O)N',
    cut: { smarts: '[CH3][NX3]([CX4;H1]([CH](C)C)C(=O)N)[CX3]=O', atoms: [9, 10] } },
  { family: 'maytansinoid', name: 'ansa macrolide with chloro-methoxy-N-methylanilide (DM1, DM4)', smarts: 'COc1cc([#6])cc(N([CH3])C(=O)CC(OC(=O)[CH]([CH3])N([CH3]))[#6])c1Cl',
    cut: { smarts: '[CH3][NX3]([CH]([CH3])C(=O)O[#6])[CX3](=O)[CX4][CX4,SX2]', atoms: [8, 9] } },
  { family: 'camptothecin', name: 'pyrrolo[3,4-b]quinoline-pyridone core (SN-38, exatecan, DXd)', smarts: 'O=c1cccc2n1Cc1c-2nc2ccccc2c1',
    cut: { smarts: '[NX3;H1;$(N[CX4;R])][CX3]=O', atoms: [1, 2] } },
  { family: 'enediyne', name: 'enediyne (calicheamicin)', smarts: 'C#CC=CC#C' },
];

// Real drug-linkers in ChEMBL draw the thiol-reactive end as maleimide (mafodotin) or as the saturated succinimide
// (vedotin, deruxtecan), so all three states are handles.
export const MOTIFS: Motif[] = [
  { label: 'maleimide', role: 'handle', smarts: 'O=C1C=CC(=O)N1[CX4]', drop: [6] },
  { label: 'succinimide', role: 'handle', smarts: 'O=C1[CH2][CH2]C(=O)N1[CX4]', drop: [6] },
  { label: 'thiosuccinimide', role: 'handle', smarts: 'O=C1[CH2]C([SX2])C(=O)N1[CX4]', drop: [7] },
  { label: 'thiol', role: 'handle', smarts: '[CX4][SX2H1]', drop: [0] },
  { label: 'val-cit', role: 'cleavable', smarts: 'NC(C(C)C)C(=O)NC(CCCNC(N)=O)C(=O)N' },
  { label: 'GGFG', role: 'cleavable', smarts: 'NCC(=O)NCC(=O)NC(Cc1ccccc1)C(=O)NCC(=O)N' },
  // p-aminobenzyl carbamate: the carbamate N belongs to the payload's amine, so it is not part of the motif
  { label: 'PAB carbamate', role: 'cleavable', smarts: '[NX3;H1]c1ccc(COC(=O)[NX3])cc1', drop: [9] },
  { label: 'disulfide', role: 'cleavable', smarts: '[#6][SX2][SX2][#6]', drop: [0, 3] },
  { label: 'acylhydrazone', role: 'cleavable', smarts: '[CX3]=N[NX3]C(=O)' },
  // the O-CH2-N aminal of the glycolamide self-immolative unit of deruxtecan
  { label: 'aminal', role: 'cleavable', smarts: '[NX3][CH2][OX2][CH2]C(=O)N', drop: [3, 4, 5, 6] },
];

export const CONJUGATE_ROLE_LABEL: Record<ConjugateRole, string> = { payload: 'Payload', cleavable: 'Cleavable trigger', handle: 'Conjugation handle', spacer: 'Spacer' };

const sorted = (s: Iterable<number>) => [...s].sort((a, b) => a - b);

export function splitConjugate(mol: MolReport, match: SmartsMatcher): ConjugateSplit {
  const empty = (status: ConjugateStatus, note: string): ConjugateSplit => ({ status, parts: [], notes: [note] });
  if (!mol.valid) return empty('no-payload', 'The structure could not be read.');
  const n = mol.atoms.length;

  // ---- 1. payload anchor ----
  const found = PAYLOADS.map((p) => ({ p, hits: match(p.smarts) })).filter((x) => x.hits.length);
  const motifHits = MOTIFS.map((m) => ({ m, hits: match(m.smarts).map((h) => h.filter((_, i) => !(m.drop ?? []).includes(i))) })).filter((x) => x.hits.length);
  if (!found.length) {
    const handles = motifHits.filter((x) => x.m.role === 'handle').map((x) => x.m.label);
    return empty('no-payload', handles.length
      ? `A conjugation handle (${[...new Set(handles)].join(', ')}) was found, but no known payload (auristatin, maytansinoid, camptothecin or enediyne).`
      : 'No known ADC payload (auristatin, maytansinoid, camptothecin, enediyne) found.');
  }
  const notes: string[] = [];
  if (found.length > 1) notes.push(`Payloads of more than one family matched (${found.map((f) => f.p.family).join(', ')}); using the first.`);
  const first = found[0]!;
  const anchor = new Set(first.hits.flat());

  // ---- 2. motifs (never inside the payload anchor) ----
  const parts: ConjugatePart[] = [];
  const motifAtoms = new Set<number>();
  // atoms where the payload's own scaffold ends (the acyl that links it); they belong to the linker side
  const cutAtoms = new Set<number>();
  if (first.p.cut) for (const h of match(first.p.cut.smarts)) for (const i of first.p.cut.atoms) if (h[i] !== undefined && !anchor.has(h[i]!)) cutAtoms.add(h[i]!);
  for (const { m, hits } of motifHits) {
    const seenSets = new Set<string>();
    for (const h of hits) {
      const atoms = h.filter((a) => !anchor.has(a) && !motifAtoms.has(a));
      const key = sorted(atoms).join(',');
      if (!atoms.length || seenSets.has(key)) continue;
      seenSets.add(key);
      atoms.forEach((a) => motifAtoms.add(a));
      parts.push({ role: m.role, atoms: sorted(atoms), label: m.label });
    }
  }

  // ---- 3. payload = reachable from the anchor without crossing a motif atom ----
  const adj: number[][] = Array.from({ length: n }, () => []);
  for (const b of mol.bonds) { adj[b.a]!.push(b.b); adj[b.b]!.push(b.a); }
  const payload = new Set<number>(anchor);
  const queue = [...anchor];
  for (let qi = 0; qi < queue.length; qi++) {
    for (const nb of adj[queue[qi]!]!) {
      if (payload.has(nb) || motifAtoms.has(nb) || cutAtoms.has(nb)) continue;
      payload.add(nb); queue.push(nb);
    }
  }
  const spacer = sorted(Array.from({ length: n }, (_, i) => i).filter((i) => !payload.has(i) && !motifAtoms.has(i)));

  parts.unshift({ role: 'payload', atoms: sorted(payload), label: first.p.family });
  if (spacer.length) parts.push({ role: 'spacer', atoms: spacer });
  const hasLinker = parts.some((p) => p.role !== 'payload');
  return {
    status: hasLinker ? 'ok' : 'payload-only',
    payload: { family: first.p.family, pattern: first.p.name },
    parts,
    notes: hasLinker ? notes : [...notes, 'A payload with no linker or conjugation handle: the free cytotoxin.'],
  };
}
