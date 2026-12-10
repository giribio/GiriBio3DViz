import type { MainModule, Mol } from '@rdkit/rdkit';
import {
  symbolOf, type AtomInfo, type BondInfo, type ChemWarning, type DepictOptions, type MolInput, type MolReport, type SmartsResult,
} from './types';

/** An initialised RDKit WASM module. Core functions take it as a parameter so they run in a worker, in Node tests, or on a server. */
export type RDKit = MainModule;

const MAX_SMARTS_MATCHES = 1000;

/**
 * Measured on RDKit 2026.09.2 (WASM), linear SMILES chains: the full pipeline (parse, JSON,
 * descriptors, InChI, 2D layout, SMARTS) works up to 500 atoms; at 600 the 2D layout traps the
 * WASM stack ("memory access out of bounds") and permanently corrupts the module; parsing alone
 * traps at 1000. Only linear chains were measured; other shapes may differ, so the Worker client
 * also recovers from traps (see ChemClient). Drug-like molecules, PROTACs and macrocycles are well
 * under 300 heavy atoms, so we refuse inputs beyond the measured-safe size. Polymers/proteins do
 * not belong in this path (Mol* handles them).
 */
export const MAX_SMILES_CHARS = 500;
export const MAX_MOLBLOCK_ATOMS = 500;

/** Returns a reason string if the input is too big to parse safely, else null. */
export function sizeGuard(input: MolInput): string | null {
  if (input.unguarded) return null;
  if (input.format === 'smiles') {
    return input.data.length > MAX_SMILES_CHARS
      ? `SMILES is ${input.data.length} characters; the limit is ${MAX_SMILES_CHARS} (the chemistry engine cannot parse larger structures safely).`
      : null;
  }
  // V2000 counts line is the 4th header line: "aaabbb..." (3-char atom count first)
  const counts = input.data.split(/\r?\n/)[3] ?? '';
  const n = /V3000/.test(counts) ? Number.NaN : parseInt(counts.slice(0, 3), 10);
  return Number.isFinite(n) && n > MAX_MOLBLOCK_ATOMS
    ? `Molblock has ${n} atoms; the limit is ${MAX_MOLBLOCK_ATOMS}.`
    : null;
}

/** Parse, run `fn`, and always free the WASM-side molecule (leaks here are leaks in the 4 GB WASM heap). */
function withMol<T>(R: RDKit, input: MolInput, fn: (m: Mol) => T): T | null {
  if (sizeGuard(input)) return null;
  // RDKit keeps Hs from a molblock unless removeHs is explicit (verified), so always say which we want.
  const details = input.format === 'molblock' ? JSON.stringify({ removeHs: input.keepHs === false }) : '{}';
  let m: Mol | null = null;
  try {
    m = R.get_mol(input.data, details);
    if (!m || !m.is_valid()) return null;
    return fn(m);
  } finally {
    m?.delete();
  }
}

interface RDJson {
  defaults?: { atom?: { z?: number; chg?: number; impHs?: number; nRad?: number }; bond?: { bo?: number } };
  molecules: {
    atoms: { z?: number; chg?: number; impHs?: number; nRad?: number }[];
    bonds: { atoms: [number, number]; bo?: number }[];
    extensions?: { name: string; aromaticAtoms?: number[]; aromaticBonds?: number[]; cipCodes?: [number, string][]; atomRings?: number[][] }[];
  }[];
}

/**
 * Perceive a molecule. Never throws on bad chemistry: an unparsable structure
 * gives `valid: false` with an error warning. Design principle 2: bond orders
 * or stereo that were not in the source are flagged, never silently guessed.
 */
export function perceive(R: RDKit, input: MolInput): MolReport {
  const source = input.source ?? (input.format === 'smiles' ? 'smiles' : 'unknown');
  const report = withMol(R, input, (m): MolReport => {
    const json = JSON.parse(m.get_json()) as RDJson;
    const mol = json.molecules[0]!;
    const rep = mol.extensions?.find((e) => e.name === 'rdkitRepresentation');
    const aromAtoms = new Set(rep?.aromaticAtoms ?? []);
    const aromBonds = new Set(rep?.aromaticBonds ?? []);
    const cip = new Map((rep?.cipCodes ?? []).map(([i, c]) => [i, c]));
    const dAtom = json.defaults?.atom ?? {};
    const dBond = json.defaults?.bond ?? {};

    const atoms: AtomInfo[] = mol.atoms.map((a, index) => {
      const z = a.z ?? dAtom.z ?? 6;
      return {
        index, element: z, symbol: symbolOf(z), charge: a.chg ?? dAtom.chg ?? 0, implicitHs: a.impHs ?? dAtom.impHs ?? 0,
        aromatic: aromAtoms.has(index), ...(cip.has(index) ? { cip: cip.get(index) } : {}),
      };
    });
    const bonds: BondInfo[] = mol.bonds.map((b, index) => {
      const aromatic = aromBonds.has(index);
      return { index, a: b.atoms[0], b: b.atoms[1], order: aromatic ? 1.5 : b.bo ?? dBond.bo ?? 1, aromatic };
    });

    const descriptors = JSON.parse(m.get_descriptors()) as Record<string, number>;
    const warnings: ChemWarning[] = [];

    if (source === 'pdb') {
      warnings.push({
        code: 'bond-orders-inferred', severity: 'warning',
        message: 'PDB files carry no bond orders. Bond orders and aromaticity shown here were assigned by perception, not read from the file. Verify against the ligand\'s known structure.',
      });
    }
    const unspecified = descriptors.NumUnspecifiedAtomStereoCenters ?? 0;
    if (unspecified > 0) {
      warnings.push({ code: 'undefined-stereo', severity: 'warning', message: `${unspecified} stereocentre(s) have no defined configuration.` });
    }
    const radicals = mol.atoms.flatMap((a, i) => ((a.nRad ?? dAtom.nRad ?? 0) > 0 ? [i] : []));
    if (radicals.length) warnings.push({ code: 'radical', severity: 'warning', message: 'Radical electrons present; check for missing hydrogens or bonds.', atoms: radicals });
    const net = atoms.reduce((n, a) => n + a.charge, 0);
    if (net !== 0) warnings.push({ code: 'net-charge', severity: 'info', message: `Net formal charge ${net > 0 ? '+' : ''}${net}.` });
    const smiles = m.get_smiles();
    if (smiles.includes('.')) warnings.push({ code: 'multiple-fragments', severity: 'info', message: 'Structure has more than one disconnected fragment.' });
    const coordDim = (m.has_coords() === 3 ? 3 : m.has_coords() === 2 ? 2 : 0) as 0 | 2 | 3;
    const hasCoords = coordDim !== 0;
    if (coordDim === 0) warnings.push({ code: 'no-3d-coordinates', severity: 'info', message: 'No coordinates in the source; a 2D layout is generated for depiction only.' });
    else if (coordDim === 2) warnings.push({ code: 'no-3d-coordinates', severity: 'info', message: 'The coordinates in the source are 2D (a flat drawing), not a 3D pose.' });

    let inchiKey: string | undefined;
    try { inchiKey = R.get_inchikey_for_inchi(m.get_inchi()); } catch { /* InChI unavailable for exotic inputs */ }

    return {
      valid: true, canonicalSmiles: smiles, ...(inchiKey ? { inchiKey } : {}), atoms, bonds, rings: rep?.atomRings ?? [], descriptors,
      hasCoords: hasCoords, coordDim, bondOrdersInferred: source === 'pdb', warnings,
    };
  });

  if (report) return report;
  const tooBig = sizeGuard(input);
  return {
    valid: false, atoms: [], bonds: [], rings: [], hasCoords: false, coordDim: 0, bondOrdersInferred: false,
    warnings: [
      tooBig
        ? { code: 'too-large', severity: 'error', message: tooBig }
        : { code: 'invalid-structure', severity: 'error', message: 'Could not parse this structure (invalid SMILES/molblock or valence the sanitiser rejects).' },
    ],
  };
}

/** Substructure search with SMARTS. Invalid SMARTS is reported, not thrown. */
export function matchSmarts(R: RDKit, input: MolInput, smarts: string, opts: { maxMatches?: number } = {}): SmartsResult {
  const cap = opts.maxMatches ?? MAX_SMARTS_MATCHES;
  const tooBig = sizeGuard(input);
  if (tooBig) return { ok: false, error: tooBig, matches: [], truncated: false };
  const q = R.get_qmol(smarts);
  if (!q) return { ok: false, error: `Invalid SMARTS: ${smarts}`, matches: [], truncated: false };
  try {
    const out = withMol(R, input, (m) => {
      const res = JSON.parse(m.get_substruct_matches(q, JSON.stringify({ maxMatches: cap + 1 }))) as { atoms: number[] }[] | Record<string, never>;
      // RDKit returns {} (not []) when nothing matches
      return Array.isArray(res) ? res.map((r) => r.atoms) : [];
    });
    if (!out) return { ok: false, error: 'Could not parse the molecule', matches: [], truncated: false };
    const truncated = out.length > cap;
    return { ok: true, matches: truncated ? out.slice(0, cap) : out, truncated };
  } finally {
    q.delete();
  }
}

/**
 * 2D depiction as SVG with optional atom/bond highlights (for the linked 2D<->3D view).
 * Works on molecules without coordinates by generating a 2D layout on a copy.
 */
export function depict(R: RDKit, input: MolInput, opts: DepictOptions = {}): string | null {
  return withMol(R, input, (m) => {
    // 3D coordinates would draw a squashed projection; lay out cleanly in 2D.
    m.set_new_coords(true);
    return m.get_svg_with_highlights(
      JSON.stringify({
        width: opts.width ?? 300, height: opts.height ?? 220,
        atoms: opts.atoms ?? [], bonds: opts.bonds ?? [],
        ...(opts.atomColors ? { highlightAtomColors: opts.atomColors } : {}),
        ...(opts.bondColors ? { highlightBondColors: opts.bondColors } : {}),
      }),
    );
  });
}

/**
 * A clean 2D layout of a molecule: one [x, y] per atom, in RDKit atom order, y pointing up as in a drawing.
 * Used to place the ligand in the interaction map. Null when the structure cannot be read.
 */
export function layout2d(R: RDKit, input: MolInput): [number, number][] | null {
  return withMol(R, input, (m) => {
    m.set_new_coords(true);
    const lines = m.get_molblock().split('\n');
    const counts = lines[3] ?? '';
    const n = parseInt(counts.slice(0, 3), 10);
    if (!Number.isFinite(n) || n <= 0) return [] as [number, number][];
    const out: [number, number][] = [];
    for (let i = 0; i < n; i++) {
      const l = lines[4 + i] ?? '';
      out.push([parseFloat(l.slice(0, 10)), parseFloat(l.slice(10, 20))]);
    }
    return out;
  });
}
