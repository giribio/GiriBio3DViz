/**
 * MolViewSpec-style JSON selectors for scene files, evaluated on an atom table.
 *
 *   {"label_asym_id": "I"}                                  one chain instance (exactly one ligand copy)
 *   {"auth_asym_id": "A", "beg_auth_seq_id": 10, "end_auth_seq_id": 20}
 *   [{"label_asym_id": "A"}, {"label_asym_id": "B"}]          an array is a union
 *
 * Within one object the fields are AND-ed. Supported fields: label_asym_id, auth_asym_id, label_seq_id,
 * auth_seq_id, beg_/end_ of either, label_comp_id, label_atom_id, type_symbol. Anything else is an error
 * that names the field, so a scene never silently selects the wrong thing.
 */
import { ParseError } from './ast';
import type { IR } from './atoms';

const FIELDS = new Set([
  'label_asym_id', 'auth_asym_id', 'label_seq_id', 'auth_seq_id', 'beg_label_seq_id', 'end_label_seq_id',
  'beg_auth_seq_id', 'end_auth_seq_id', 'label_comp_id', 'label_atom_id', 'type_symbol',
]);
const NONE: IR = { op: 'none' };
const and = (a: IR, b: IR): IR => ({ op: 'and', a, b });
const or = (a: IR, b: IR): IR => ({ op: 'or', a, b });
const fail = (msg: string): never => { throw new ParseError(msg, { start: 0, end: 0 }); };

function one(o: unknown): IR {
  if (!o || typeof o !== 'object' || Array.isArray(o)) return fail('A MolViewSpec selector must be an object like {"label_asym_id": "A"} or an array of them');
  const f = o as Record<string, unknown>;
  for (const k of Object.keys(f)) if (!FIELDS.has(k)) fail(`MolViewSpec field "${k}" is not supported (supported: ${[...FIELDS].join(', ')})`);
  const str = (k: string) => { const v = f[k]; if (typeof v !== 'string' || !v) fail(`"${k}" must be a non-empty string`); return v as string; };
  const int = (k: string) => { const v = f[k]; if (typeof v !== 'number' || !Number.isInteger(v)) fail(`"${k}" must be an integer`); return v as number; };
  let ir: IR = { op: 'all' };
  if ('label_asym_id' in f) ir = and(ir, { op: 'asym', ids: [str('label_asym_id')] });
  if ('auth_asym_id' in f) ir = and(ir, { op: 'chain', ids: [str('auth_asym_id')] });
  if ('label_comp_id' in f) ir = and(ir, { op: 'resn', names: [str('label_comp_id')] });
  if ('label_atom_id' in f) ir = and(ir, { op: 'name', names: [str('label_atom_id')] });
  if ('type_symbol' in f) ir = and(ir, { op: 'elem', names: [str('type_symbol')] });
  for (const [prefix, op] of [['label', 'labelseq'], ['auth', 'resi']] as const) {
    const exact = `${prefix}_seq_id`, beg = `beg_${prefix}_seq_id`, end = `end_${prefix}_seq_id`;
    if (exact in f) ir = and(ir, { op, ranges: [[int(exact), int(exact)]] });
    if (beg in f || end in f) ir = and(ir, { op, ranges: [[beg in f ? int(beg) : -Infinity, end in f ? int(end) : Infinity]] });
  }
  return ir;
}

export function mvsSelectorToIR(input: unknown): IR {
  const items = Array.isArray(input) ? input : [input];
  if (!items.length) return NONE;
  return items.map(one).reduce(or);
}

export function parseMvsSelector(text: string): IR {
  let v: unknown;
  try { v = JSON.parse(text); } catch (e) { return fail(`The MolViewSpec selector is not valid JSON: ${(e as Error).message}`); }
  return mvsSelectorToIR(v);
}
