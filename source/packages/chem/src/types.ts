export type MolFormat = 'smiles' | 'molblock';

/** Where the structure came from. Drives how much we trust its bond orders. */
export type MolSource = 'smiles' | 'sdf' | 'pdb' | 'unknown';

export interface MolInput {
  format: MolFormat;
  data: string;
  source?: MolSource;
  /** keep explicit hydrogens so atom indices match the 3D structure (molblock only; default true) */
  keepHs?: boolean;
  /** bypass the size guard. Only for tests that deliberately provoke a WASM trap. */
  unguarded?: boolean;
}

export type WarningCode =
  | 'invalid-structure'
  | 'too-large'
  | 'bond-orders-inferred'
  | 'undefined-stereo'
  | 'radical'
  | 'multiple-fragments'
  | 'net-charge'
  | 'no-3d-coordinates';

export interface ChemWarning {
  code: WarningCode;
  severity: 'error' | 'warning' | 'info';
  message: string;
  /** atoms the warning is about, when it is local */
  atoms?: number[];
}

export interface AtomInfo {
  index: number;
  element: number; // atomic number
  symbol: string;
  charge: number;
  implicitHs: number;
  aromatic: boolean;
  /** CIP label if assigned: 'R' | 'S' */
  cip?: string;
}

export interface BondInfo {
  index: number;
  a: number;
  b: number;
  /** 1, 2, 3, or 1.5 for aromatic */
  order: number;
  aromatic: boolean;
}

export interface MolReport {
  valid: boolean;
  canonicalSmiles?: string;
  inchiKey?: string;
  atoms: AtomInfo[];
  bonds: BondInfo[];
  /** smallest set of smallest rings, as atom-index lists */
  rings: number[][];
  /** exact MW, cLogP, TPSA, HBD/HBA, rotatable bonds, ring counts ... straight from RDKit */
  descriptors?: Record<string, number>;
  hasCoords: boolean;
  /** dimensionality of the source coordinates: 0 none, 2 flat (a drawing), 3 a real 3D pose */
  coordDim: 0 | 2 | 3;
  /** true when bond orders did not come from the source file and were assigned by perception */
  bondOrdersInferred: boolean;
  warnings: ChemWarning[];
}

export interface SmartsResult {
  ok: boolean;
  error?: string;
  /** each match is the list of molecule atom indices, in SMARTS atom order */
  matches: number[][];
  truncated: boolean;
}

export interface DepictOptions {
  width?: number;
  height?: number;
  atoms?: number[];
  bonds?: number[];
  /** per-atom / per-bond highlight colour as [r, g, b] in 0..1; uncoloured highlights use RDKit's default */
  atomColors?: Record<number, [number, number, number]>;
  bondColors?: Record<number, [number, number, number]>;
}

const SYMBOLS = ['', 'H', 'He', 'Li', 'Be', 'B', 'C', 'N', 'O', 'F', 'Ne', 'Na', 'Mg', 'Al', 'Si', 'P', 'S', 'Cl', 'Ar', 'K', 'Ca',
  'Sc', 'Ti', 'V', 'Cr', 'Mn', 'Fe', 'Co', 'Ni', 'Cu', 'Zn', 'Ga', 'Ge', 'As', 'Se', 'Br', 'Kr', 'Rb', 'Sr', 'Y', 'Zr', 'Nb', 'Mo',
  'Tc', 'Ru', 'Rh', 'Pd', 'Ag', 'Cd', 'In', 'Sn', 'Sb', 'Te', 'I', 'Xe'];
export const symbolOf = (z: number) => SYMBOLS[z] ?? `#${z}`;
