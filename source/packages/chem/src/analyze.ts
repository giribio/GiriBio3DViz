import { protacTerm, resolveSelection, type Resolved } from '@vizu/select';
import { depict, matchSmarts, perceive, type RDKit } from './core';
import { splitProtac, type PartRole, type ProtacSplit, type SplitOptions } from './protac';
import { splitConjugate, type ConjugateRole, type ConjugateSplit } from './conjugate';
import { buildReference, perceivePeptide, type PeptideReport, type Reference } from './peptide';
import type { DepictOptions, MolInput, MolReport } from './types';

export interface AnalyzeRequest {
  input: MolInput;
  /** optional selection expression to resolve against this molecule */
  selection?: string;
  split?: SplitOptions;
  depict?: { width?: number; height?: number };
}

export interface SelectionOut {
  ok: boolean;
  atoms: number[];
  issues: Resolved['issues'];
  label: string;
  canonical: string;
}

export interface AnalyzeResult {
  mol: MolReport;
  split: ProtacSplit;
  /** drug-linker split (ADC / PDC payload conjugates); looked for only when the molecule is not a PROTAC */
  conjugate: ConjugateSplit;
  /** peptide read from the graph (residues, D/L, termini, disulfides, HELM); kind 'none' when it is not a peptide */
  peptide: PeptideReport;
  selection?: SelectionOut;
  /** 2D depiction coloured by part (when split) with the selection outlined */
  svg: string | null;
}

/** Part colours, [r,g,b] 0..1. Chosen to be distinguishable for the common colour-vision deficiencies (Okabe-Ito). */
// RDKit truncates (not rounds) 0..1 floats to bytes, so the +0.5 keeps each channel exactly at its integer value.
const rgb = (r: number, g: number, b: number): [number, number, number] => [(r + 0.5) / 255, (g + 0.5) / 255, (b + 0.5) / 255];
export const PART_COLORS: Record<PartRole, [number, number, number]> = {
  'e3-ligand': rgb(0, 114, 178), // #0072B2 blue
  'e3-cap': rgb(86, 180, 233), // #56B4E9 sky
  linker: rgb(230, 159, 0), // #E69F00 orange
  warhead: rgb(0, 158, 115), // #009E73 green
};
/** ADC drug-linker part colours (Okabe-Ito, distinct from the PROTAC set): payload vermillion, trigger reddish purple, handle yellow, spacer grey. */
export const CONJUGATE_COLORS: Record<ConjugateRole, [number, number, number]> = {
  payload: rgb(213, 94, 0),
  cleavable: rgb(204, 121, 167),
  handle: rgb(240, 228, 66),
  spacer: rgb(153, 153, 153),
};
export const SELECTION_COLOR = rgb(204, 121, 167); // #CC79A7 reddish purple

// the amino-acid side-chain table is built once per RDKit instance (20 tiny molecules)
const refCache = new WeakMap<object, Reference>();
function peptideReference(R: RDKit): Reference {
  let r = refCache.get(R);
  if (!r) { r = buildReference((smiles) => perceive(R, { format: 'smiles', data: smiles })); refCache.set(R, r); }
  return r;
}

/** One round trip for the molecule panel: perceive, split, resolve a selection, depict. Runs in the worker. */
export function analyzeMolecule(R: RDKit, req: AnalyzeRequest): AnalyzeResult {
  const mol = perceive(R, req.input);
  const matcher = (smarts: string) => matchSmarts(R, req.input, smarts).matches;
  const split = mol.valid ? splitProtac(mol, matcher, req.split) : splitProtac(mol, () => []);
  const conjugate = mol.valid && split.status !== 'ok' ? splitConjugate(mol, matcher) : splitConjugate(mol, () => []);

  let selection: SelectionOut | undefined;
  if (req.selection?.trim() && mol.valid) {
    const r = resolveSelection(req.selection, {
      universe: mol.atoms.map((a) => a.index),
      term: protacTerm(split),
      smarts: (p) => matchSmarts(R, req.input, p),
    });
    selection = { ok: r.ok, atoms: [...r.atoms].sort((a, b) => a - b), issues: r.issues, label: r.label, canonical: r.canonical };
  }

  let svg: string | null = null;
  if (mol.valid) {
    const atomColors: Record<number, [number, number, number]> = {};
    const roleOf = new Map<number, string>();
    const colorOf = (role: string): [number, number, number] => PART_COLORS[role as PartRole] ?? CONJUGATE_COLORS[role as ConjugateRole];
    if (split.status === 'ok') {
      for (const p of split.parts) for (const a of p.atoms) { roleOf.set(a, p.role); atomColors[a] = colorOf(p.role); }
    } else if (conjugate.status === 'ok') {
      // a payload conjugate (ADC drug-linker): colour its parts instead
      for (const p of conjugate.parts) for (const a of p.atoms) { roleOf.set(a, p.role); atomColors[a] = colorOf(p.role); }
    }
    // a bond takes the part colour when both ends are in the same part
    const bondColors: Record<number, [number, number, number]> = {};
    const bonds: number[] = [];
    for (const b of mol.bonds) {
      const ra = roleOf.get(b.a), rb = roleOf.get(b.b);
      if (ra && ra === rb) { bondColors[b.index] = colorOf(ra); bonds.push(b.index); }
    }
    const opts: DepictOptions = { width: req.depict?.width ?? 460, height: req.depict?.height ?? 320, atoms: [...roleOf.keys()], bonds, atomColors, bondColors };
    // selected atoms get the selection colour on top of the part colour
    if (selection?.ok && selection.atoms.length) {
      const sel = new Set(selection.atoms);
      for (const a of sel) atomColors[a] = SELECTION_COLOR;
      opts.atoms = [...new Set([...(opts.atoms ?? []), ...sel])];
      for (const b of mol.bonds) if (sel.has(b.a) && sel.has(b.b)) { bondColors[b.index] = SELECTION_COLOR; if (!bonds.includes(b.index)) bonds.push(b.index); }
    }
    svg = depict(R, req.input, opts);
  }
  const peptide = mol.valid && mol.atoms.length >= 6 ? perceivePeptide(mol, peptideReference(R)) : perceivePeptide({ ...mol, valid: false }, peptideReference(R));
  return { mol, split, conjugate, peptide, ...(selection ? { selection } : {}), svg };
}
