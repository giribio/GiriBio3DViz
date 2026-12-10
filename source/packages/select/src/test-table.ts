// Test helper: a real BinaryCIF from tests/fixtures -> AtomTable. Not part of the shipped package.
import fs from 'node:fs';
import path from 'node:path';
import { AtomSelector, type AtomKind, type AtomTable } from './atoms';

export interface Loaded {
  table: AtomTable;
  selector: AtomSelector;
  /** label_asym_id -> entity description */
  description: Map<string, string>;
  /** label_asym_id -> entity sequence (one letter), for polymer chains */
  sequence: Map<string, string>;
}

const ONE: Record<string, string> = { ALA: 'A', ARG: 'R', ASN: 'N', ASP: 'D', CYS: 'C', GLN: 'Q', GLU: 'E', GLY: 'G', HIS: 'H', ILE: 'I', LEU: 'L', LYS: 'K', MET: 'M', PHE: 'F', PRO: 'P', SER: 'S', THR: 'T', TRP: 'W', TYR: 'Y', VAL: 'V' };
export const oneLetter = (comp: string) => ONE[comp] ?? 'X';

export async function loadTable(file: string): Promise<Loaded> {
  const bcif = await import('molstar/lib/mol-io/reader/cif/binary/parser.js');
  const parsed = await bcif.parseCifBinary(new Uint8Array(fs.readFileSync(path.resolve(__dirname, '../../../tests/fixtures', file)))).run();
  if (parsed.isError) throw new Error(parsed.message);
  const data = parsed.result.blocks[0]!;
  const col = (cat: string, name: string) => data.categories[cat]!.getField(name)!;
  const entType = new Map<string, string>(), entDesc = new Map<string, string>();
  const ent = data.categories.entity!;
  for (let i = 0; i < ent.rowCount; i++) { const id = col('entity', 'id').str(i); entType.set(id, col('entity', 'type').str(i)); entDesc.set(id, col('entity', 'pdbx_description').str(i)); }
  const entSeq = new Map<string, string>();
  const poly = data.categories.entity_poly;
  if (poly) for (let i = 0; i < poly.rowCount; i++) entSeq.set(col('entity_poly', 'entity_id').str(i), col('entity_poly', 'pdbx_seq_one_letter_code_can').str(i).replace(/\s+/g, ''));
  const f = (k: string) => col('atom_site', k);
  const n = data.categories.atom_site!.rowCount;
  const [asym, auth, seq, ins, comp, name, sym, eid, lseq] = ['label_asym_id', 'auth_asym_id', 'auth_seq_id', 'pdbx_PDB_ins_code', 'label_comp_id', 'label_atom_id', 'type_symbol', 'label_entity_id', 'label_seq_id'].map(f);
  const per = new Map<string, number>();
  for (let i = 0; i < n; i++) per.set(asym!.str(i), (per.get(asym!.str(i)) ?? 0) + 1);
  const T: AtomTable = { n, asym: [], chain: [], resSeq: [], ins: [], labelSeq: [], resName: [], atomName: [], element: [], x: new Float32Array(n), y: new Float32Array(n), z: new Float32Array(n), kind: [], polymer: [] };
  const description = new Map<string, string>(), sequence = new Map<string, string>();
  for (let i = 0; i < n; i++) {
    const a = asym!.str(i);
    T.asym.push(a); T.chain.push(auth!.str(i)); T.resSeq.push(seq!.int(i)); T.ins.push(ins!.str(i)); T.labelSeq.push(lseq!.int(i));
    T.resName.push(comp!.str(i)); T.atomName.push(name!.str(i)); T.element.push(sym!.str(i));
    (T.x as Float32Array)[i] = f('Cartn_x').float(i); (T.y as Float32Array)[i] = f('Cartn_y').float(i); (T.z as Float32Array)[i] = f('Cartn_z').float(i);
    const e = eid!.str(i), et = entType.get(e);
    const kind: AtomKind = et === 'polymer' ? 'polymer' : et === 'water' ? 'water' : et === 'non-polymer' ? (per.get(a)! > 1 ? 'ligand' : 'ion') : 'other';
    T.kind.push(kind); T.polymer.push(kind === 'polymer' ? 'protein' : '');
    description.set(a, entDesc.get(e) ?? '');
    if (kind === 'polymer' && entSeq.has(e)) sequence.set(a, entSeq.get(e)!);
  }
  return { table: T, selector: new AtomSelector(T), description, sequence };
}
