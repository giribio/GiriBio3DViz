/**
 * GiriBio3DViz scene spec: a text (JSON) description of a view that opens the same way
 * in the browser, desktop app, notebook or a slide. A superset of MolViewSpec
 * ideas: structures + selections + representations, plus modality parts,
 * semantic selections and comments (which MolViewSpec has no place for).
 *
 * Rules that keep scenes diffable and durable:
 *  - every list item has a stable string `id` (diffs match by id, not index)
 *  - references are by id (never by array position)
 *  - selections are stored as *expressions* with a plain-English label, never as
 *    atom indices, so a shared view re-selects after renumbering/re-prediction
 */

export const SCENE_VERSION = 1;
export const SCENE_KIND = 'vizu-scene';

export type SelectionDialect =
  | 'semantic' // protac:linker, ab(H):CDR3[IMGT], ternary:interface(POI,E3)
  | 'pymol'
  | 'chimerax'
  | 'vmd'
  | 'jmol'
  | 'smarts'
  | 'mvs'; // MolViewSpec label-field selector

export interface Expression {
  dialect: SelectionDialect;
  text: string;
}

export type StructureSource =
  | { type: 'url'; url: string; format: 'mmcif' | 'bcif' | 'pdb' | 'sdf' | 'mol2' }
  | { type: 'pdb-id'; id: string } // resolved by the host (RCSB/PDBe/on-prem mirror)
  | { type: 'alphafold'; accession: string } // a predicted model from the AlphaFold Database, by UniProt accession
  | { type: 'inline'; format: 'mmcif' | 'pdb' | 'sdf'; data: string };

export interface StructureDef {
  id: string;
  label?: string;
  source: StructureSource;
  /** model/assembly choice, mirrors MolViewSpec structure params */
  assembly?: { type: 'model' | 'assembly'; id?: string };
  /** which model of a multi-model entry (NMR ensemble, docking poses) to show; 1-based like PDB MODEL records. Default 1. */
  model?: number;
}

export interface SelectionDef {
  id: string;
  /** Plain-English label shown in the UI, e.g. "CDR-H3 (IMGT)". Required by design principle 2. */
  label: string;
  structure: string; // StructureDef.id
  expr: Expression;
}

export type RepresentationType =
  | 'cartoon' | 'ball-and-stick' | 'spacefill' | 'surface' | 'line' | 'backbone' | 'carbohydrate';

export type ColorSpec =
  | { kind: 'uniform'; color: string } // CSS name or #rrggbb
  | { kind: 'chain' }
  | { kind: 'element' }
  | { kind: 'property'; property: 'plddt' | 'bfactor' | 'hydrophobicity' | 'charge' | 'conservation' };

export interface RepresentationDef {
  id: string;
  structure: string;
  /** omit to represent the whole structure */
  selection?: string; // SelectionDef.id
  type: RepresentationType;
  color: ColorSpec;
  opacity?: number; // 0..1
}

/** Modality layer: a named part/role (warhead, linker, POI, CDR-H3, payload, ...). */
export interface PartDef {
  id: string;
  structure: string;
  modality: 'protac' | 'glue' | 'ternary' | 'antibody' | 'adc' | 'peptide' | 'nucleic-acid' | 'small-molecule' | 'other';
  role: string; // e.g. "warhead", "linker", "e3-ligand", "POI", "CDR-H3"
  label: string;
  selection: string; // SelectionDef.id
  /** how confident the classifier was; 1 for manual corrections */
  confidence?: number;
  source?: 'auto' | 'manual';
}

export interface Camera {
  position: [number, number, number];
  target: [number, number, number];
  up: [number, number, number];
  /** vertical field of view in degrees */
  fov?: number;
}

export interface CommentDef {
  id: string;
  text: string;
  author?: string;
  created?: string; // ISO 8601
  /** pin to atoms; omit for a general note */
  selection?: string;
}

export interface Scene {
  kind: typeof SCENE_KIND;
  version: number;
  meta: { title?: string; description?: string; created?: string; generator?: string };
  structures: StructureDef[];
  selections: SelectionDef[];
  representations: RepresentationDef[];
  parts: PartDef[];
  camera: Camera | null;
  comments: CommentDef[];
  /** preferences only; the host may ignore them. Scenes must look right on any tier. */
  render?: { tierHint?: 'T1' | 'T2' | 'T3'; background?: string };
}

export interface ValidationIssue {
  path: string; // e.g. "representations[2].selection"
  message: string;
}
