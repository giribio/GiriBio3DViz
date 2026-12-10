import { ParseError, parseSelection } from '@vizu/select';
import { SCENE_KIND, SCENE_VERSION, type Scene, type ValidationIssue } from './types';

const DIALECTS = ['semantic', 'pymol', 'chimerax', 'vmd', 'jmol', 'smarts', 'mvs'];
const REPS = ['cartoon', 'ball-and-stick', 'spacefill', 'surface', 'line', 'backbone', 'carbohydrate'];
const MODALITIES = ['protac', 'glue', 'ternary', 'antibody', 'adc', 'peptide', 'nucleic-acid', 'small-molecule', 'other'];
const FORMATS = ['mmcif', 'bcif', 'pdb', 'sdf', 'mol2'];
const PROPS = ['plddt', 'bfactor', 'hydrophobicity', 'charge', 'conservation'];

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
const isVec3 = (v: unknown) => Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number' && Number.isFinite(n));

/**
 * Structural + referential validation. Returns every problem found (empty = valid)
 * so tooling can show them all at once. Never throws.
 */
export function validateScene(input: unknown): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const add = (path: string, message: string) => issues.push({ path, message });

  if (!isObj(input)) return [{ path: '', message: 'scene must be an object' }];
  if (input.kind !== SCENE_KIND) add('kind', `must be "${SCENE_KIND}"`);
  if (input.version !== SCENE_VERSION) add('version', `unsupported version ${String(input.version)} (expected ${SCENE_VERSION}; migrate first)`);
  if (!isObj(input.meta)) add('meta', 'must be an object');

  const list = (key: string): Obj[] => {
    const v = input[key];
    if (!Array.isArray(v)) { add(key, 'must be an array'); return []; }
    return v.filter((x, i) => (isObj(x) ? true : (add(`${key}[${i}]`, 'must be an object'), false))) as Obj[];
  };
  const ids = (key: string, items: Obj[]) => {
    const seen = new Set<string>();
    items.forEach((it, i) => {
      if (!isStr(it.id)) add(`${key}[${i}].id`, 'id is required');
      else if (seen.has(it.id)) add(`${key}[${i}].id`, `duplicate id "${it.id}"`);
      else seen.add(it.id);
    });
    return seen;
  };

  const structures = list('structures');
  const selections = list('selections');
  const reps = list('representations');
  const parts = list('parts');
  const comments = list('comments');
  const structIds = ids('structures', structures);
  const selIds = ids('selections', selections);
  ids('representations', reps); ids('parts', parts); ids('comments', comments);

  structures.forEach((s, i) => {
    const src = s.source;
    if (!isObj(src)) return add(`structures[${i}].source`, 'required');
    if (src.type === 'url') {
      if (!isStr(src.url)) add(`structures[${i}].source.url`, 'required');
      if (!FORMATS.includes(src.format as string)) add(`structures[${i}].source.format`, `must be one of ${FORMATS.join(', ')}`);
    } else if (src.type === 'alphafold') {
      if (!isStr(src.accession)) add(`structures[${i}].source.accession`, 'required');
    } else if (src.type === 'pdb-id') {
      if (!isStr(src.id)) add(`structures[${i}].source.id`, 'required');
      if (s.model !== undefined && !(Number.isInteger(s.model) && (s.model as number) >= 1)) add(`structures[${i}].model`, 'must be a whole number, 1 or more');
    } else if (src.type === 'inline') {
      if (!isStr(src.data)) add(`structures[${i}].source.data`, 'required');
    } else add(`structures[${i}].source.type`, 'must be url | pdb-id | alphafold | inline');
  });

  const refStructure = (path: string, id: unknown) => {
    if (!isStr(id)) add(path, 'required');
    else if (!structIds.has(id)) add(path, `unknown structure "${id}"`);
  };
  const refSelection = (path: string, id: unknown, required: boolean) => {
    if (id === undefined && !required) return;
    if (!isStr(id)) add(path, 'required');
    else if (!selIds.has(id)) add(path, `unknown selection "${id}"`);
  };

  selections.forEach((s, i) => {
    if (!isStr(s.label)) add(`selections[${i}].label`, 'plain-English label is required');
    refStructure(`selections[${i}].structure`, s.structure);
    const e = s.expr;
    if (!isObj(e) || !DIALECTS.includes(e.dialect as string) || !isStr(e.text)) {
      add(`selections[${i}].expr`, `must be { dialect: ${DIALECTS.join('|')}, text }`);
    } else if (e.dialect === 'semantic') {
      // catch malformed semantic expressions when the scene loads, not later in the viewer
      try { parseSelection(e.text as string); } catch (err) {
        if (err instanceof ParseError) add(`selections[${i}].expr.text`, `${err.message} (at character ${err.pos.start})`);
        else throw err;
      }
    }
  });

  reps.forEach((r, i) => {
    refStructure(`representations[${i}].structure`, r.structure);
    refSelection(`representations[${i}].selection`, r.selection, false);
    if (!REPS.includes(r.type as string)) add(`representations[${i}].type`, `must be one of ${REPS.join(', ')}`);
    const c = r.color;
    if (!isObj(c)) add(`representations[${i}].color`, 'required');
    else if (c.kind === 'uniform' ? !isStr(c.color) : c.kind === 'property' ? !PROPS.includes(c.property as string) : !(c.kind === 'chain' || c.kind === 'element')) {
      add(`representations[${i}].color`, 'invalid color spec');
    }
    if (r.opacity !== undefined && !(typeof r.opacity === 'number' && r.opacity >= 0 && r.opacity <= 1)) {
      add(`representations[${i}].opacity`, 'must be a number in 0..1');
    }
  });

  parts.forEach((p, i) => {
    refStructure(`parts[${i}].structure`, p.structure);
    refSelection(`parts[${i}].selection`, p.selection, true);
    if (!MODALITIES.includes(p.modality as string)) add(`parts[${i}].modality`, `must be one of ${MODALITIES.join(', ')}`);
    if (!isStr(p.role)) add(`parts[${i}].role`, 'required');
    if (!isStr(p.label)) add(`parts[${i}].label`, 'required');
    if (p.confidence !== undefined && !(typeof p.confidence === 'number' && p.confidence >= 0 && p.confidence <= 1)) {
      add(`parts[${i}].confidence`, 'must be a number in 0..1');
    }
  });

  comments.forEach((c, i) => {
    if (!isStr(c.text)) add(`comments[${i}].text`, 'required');
    refSelection(`comments[${i}].selection`, c.selection, false);
  });

  const cam = input.camera;
  if (cam !== null && cam !== undefined) {
    if (!isObj(cam)) add('camera', 'must be an object or null');
    else for (const k of ['position', 'target', 'up']) if (!isVec3(cam[k])) add(`camera.${k}`, 'must be [x, y, z] numbers');
  }
  return issues;
}

export function isScene(input: unknown): input is Scene {
  return validateScene(input).length === 0;
}
