import { beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  AtomSelector, ParseError, parseChimeraX, parsePyMol, parseSelection, parseVMD, resolveSelection,
  type AtomKind, type AtomTable, type IR,
} from './index';

/** The real PDB 5T35 (BRD4-BD2 : MZ1 : VHL:ElonginB:ElonginC, two copies), read straight from the BinaryCIF. */
let t: AtomTable;
let sel: AtomSelector;
const count = (mask: Uint8Array) => mask.reduce((s, v) => s + v, 0);
const run = (ir: IR) => sel.evaluate(ir);
/** independent ground truth: a plain loop over the table, no selector code */
const loop = (f: (i: number) => boolean) => { let n = 0; for (let i = 0; i < t.n; i++) if (f(i)) n++; return n; };

beforeAll(async () => {
  const bcif = await import('molstar/lib/mol-io/reader/cif/binary/parser.js');
  const parsed = await bcif.parseCifBinary(new Uint8Array(fs.readFileSync(path.resolve(__dirname, '../../../tests/fixtures/5t35.bcif')))).run();
  if (parsed.isError) throw new Error(parsed.message);
  const data = parsed.result.blocks[0]!;
  const col = (cat: string, name: string) => data.categories[cat]!.getField(name)!;
  const entType = new Map<string, string>();
  const ent = data.categories.entity!;
  for (let i = 0; i < ent.rowCount; i++) entType.set(col('entity', 'id').str(i), col('entity', 'type').str(i));
  const n = data.categories.atom_site!.rowCount;
  const f = (k: string) => col('atom_site', k);
  const [asym, auth, seq, ins, comp, name, sym, ent_id, lseq] = ['label_asym_id', 'auth_asym_id', 'auth_seq_id', 'pdbx_PDB_ins_code', 'label_comp_id', 'label_atom_id', 'type_symbol', 'label_entity_id', 'label_seq_id'].map(f);
  const per = new Map<string, number>();
  for (let i = 0; i < n; i++) per.set(asym!.str(i), (per.get(asym!.str(i)) ?? 0) + 1);
  const T: AtomTable = { n, asym: [], chain: [], resSeq: [], ins: [], labelSeq: [], resName: [], atomName: [], element: [], x: new Float32Array(n), y: new Float32Array(n), z: new Float32Array(n), kind: [], polymer: [] };
  for (let i = 0; i < n; i++) {
    T.asym.push(asym!.str(i)); T.chain.push(auth!.str(i)); T.resSeq.push(seq!.int(i)); T.ins.push(ins!.str(i));
    T.labelSeq.push(lseq!.int(i)); T.resName.push(comp!.str(i)); T.atomName.push(name!.str(i)); T.element.push(sym!.str(i));
    (T.x as Float32Array)[i] = f('Cartn_x').float(i); (T.y as Float32Array)[i] = f('Cartn_y').float(i); (T.z as Float32Array)[i] = f('Cartn_z').float(i);
    const et = entType.get(ent_id!.str(i));
    const kind: AtomKind = et === 'polymer' ? 'polymer' : et === 'water' ? 'water' : et === 'non-polymer' ? (per.get(asym!.str(i))! > 1 ? 'ligand' : 'ion') : 'other';
    T.kind.push(kind); T.polymer.push(kind === 'polymer' ? 'protein' : '');
  }
  t = T;
  sel = new AtomSelector(T);
}, 60_000);

describe('the table reflects the real file', () => {
  it('has the expected inventory', () => {
    expect(t.n).toBe(7415 + 0); // deposited_atom_count of 5T35
    expect(loop((i) => t.kind[i] === 'polymer')).toBe(885 + 814 + 689 + 1215 + 901 + 810 + 689 + 1188);
    expect(loop((i) => t.kind[i] === 'ligand')).toBe(138); // MZ1 twice, 69 heavy atoms each
    expect(loop((i) => t.kind[i] === 'water')).toBe(86);
  });
});

describe('PyMOL dialect', () => {
  it('chain / resn / kinds match plain loops over the file', () => {
    expect(count(run(parsePyMol('chain D')))).toBe(loop((i) => t.chain[i] === 'D')); // author chain: includes the ligand and waters filed under D
    expect(count(run(parsePyMol('chain A+B')))).toBe(loop((i) => t.chain[i] === 'A' || t.chain[i] === 'B'));
    expect(count(run(parsePyMol('resn HOH')))).toBe(86);
    expect(count(run(parsePyMol('solvent')))).toBe(86);
    expect(count(run(parsePyMol('organic')))).toBe(138);
    expect(count(run(parsePyMol('resn 759')))).toBe(138);
    expect(count(run(parsePyMol('polymer')))).toBe(7191);
    expect(count(run(parsePyMol('hetatm')))).toBe(t.n - 7191);
    expect(count(run(parsePyMol('all')))).toBe(t.n);
  });

  it('resi ranges, name lists, wildcards, elements, boolean logic', () => {
    const resA = [...new Set(t.resSeq.filter((_, i) => t.chain[i] === 'A' && t.kind[i] === 'polymer'))].sort((a, b) => a - b);
    const lo = resA[10]!, hi = resA[40]!;
    expect(count(run(parsePyMol(`chain A and resi ${lo}-${hi}`)))).toBe(loop((i) => t.chain[i] === 'A' && t.kind[i] === 'polymer' && t.resSeq[i]! >= lo && t.resSeq[i]! <= hi));
    expect(count(run(parsePyMol('polymer and name CA')))).toBe(loop((i) => t.kind[i] === 'polymer' && t.atomName[i] === 'CA'));
    expect(count(run(parsePyMol('polymer and name CA+CB')))).toBe(loop((i) => t.kind[i] === 'polymer' && (t.atomName[i] === 'CA' || t.atomName[i] === 'CB')));
    expect(count(run(parsePyMol('name C*')))).toBe(loop((i) => t.atomName[i]!.startsWith('C')));
    expect(count(run(parsePyMol('elem S')))).toBe(loop((i) => t.element[i] === 'S'));
    expect(count(run(parsePyMol('chain A and not name CA')))).toBe(loop((i) => t.chain[i] === 'A' && t.atomName[i] !== 'CA'));
    expect(count(run(parsePyMol('(chain A or chain B) and organic')))).toBe(0); // the ligand is filed under D and H
    expect(count(run(parsePyMol('c. A and i. 400-410 and n. CA'))))
      .toBe(count(run(parsePyMol('chain A and resi 400-410 and name CA')))); // abbreviations
  });

  it('backbone / sidechain partition a protein', () => {
    const bb = count(run(parsePyMol('polymer and backbone'))), sc = count(run(parsePyMol('polymer and sidechain')));
    expect(bb).toBeGreaterThan(0);
    expect(bb + sc).toBe(loop((i) => t.kind[i] === 'polymer'));
  });

  it('within / around / expand / byres agree with brute-force geometry', () => {
    const lig: number[] = []; for (let i = 0; i < t.n; i++) if (t.resName[i] === '759' && t.asym[i] === 'I') lig.push(i);
    const near = (r: number) => { const s = new Set<number>(); for (let j = 0; j < t.n; j++) for (const i of lig) { const dx = t.x[i]! - t.x[j]!, dy = t.y[i]! - t.y[j]!, dz = t.z[i]! - t.z[j]!; if (dx * dx + dy * dy + dz * dz <= r * r) { s.add(j); break; } } return s; };
    const within4 = near(4);
    const asymI = parsePyMol('resn 759 and chain D'); // chain D holds both the protein VHL (asym D) and ligand I
    void asymI;
    const got = AtomSelector.indices(run(parsePyMol('within 4 of (resn 759 and chain D)')));
    // `chain D` + `resn 759` is exactly ligand I (author chain D), so this is "within 4 of ligand I"
    expect(new Set(got)).toEqual(within4);
    const around = AtomSelector.indices(run(parsePyMol('(resn 759 and chain D) around 4')));
    expect(new Set(around)).toEqual(new Set([...within4].filter((j) => !lig.includes(j)))); // around excludes the selection itself
    expect(count(run(parsePyMol('(resn 759 and chain D) expand 4')))).toBe(within4.size);
    // byres widens to whole residues
    const byres = run(parsePyMol('byres (polymer within 4 of (resn 759 and chain D))'));
    expect(count(byres)).toBeGreaterThan(count(run(parsePyMol('polymer within 4 of (resn 759 and chain D)'))));
    const keys = new Set<string>(); AtomSelector.indices(run(parsePyMol('polymer within 4 of (resn 759 and chain D)'))).forEach((i) => keys.add(`${t.asym[i]}|${t.resSeq[i]}`));
    expect(count(byres)).toBe(loop((i) => keys.has(`${t.asym[i]}|${t.resSeq[i]}`) && t.kind[i] === 'polymer'));
  });

  it('rejects unsupported keywords and malformed input with a position', () => {
    for (const [src, msg, at] of [['bfactor > 20', 'PyMOL keyword "bfactor"', 0], ['chain A and', 'ends too early', 11], ['within x of all', 'distance', 7], ['within 5 all', 'Expected "of"', 9], ['chain A )', 'Unexpected ")"', 8], ['resi 4a', 'not a residue number', 5], ['', 'Empty', 0]] as const) {
      try { parsePyMol(src); expect.unreachable(src); } catch (e) {
        expect(e).toBeInstanceOf(ParseError);
        expect((e as ParseError).message, src).toContain(msg);
        expect((e as ParseError).pos.start, src).toBe(at);
      }
    }
  });
});

describe('ChimeraX and VMD dialects select the same atoms as PyMOL for the same intent', () => {
  const same = (a: IR, b: IR) => expect(AtomSelector.indices(run(a))).toEqual(AtomSelector.indices(run(b)));

  it('chain / residue / atom specs', () => {
    same(parseChimeraX('/A:400-410@CA'), parsePyMol('chain A and resi 400-410 and name CA'));
    same(parseChimeraX('/A,B'), parsePyMol('chain A+B'));
    // NB: in ChimeraX digits are residue NUMBERS, so a ligand called 759 is selected with the ligand keyword
    same(parseChimeraX(':HOH'), parsePyMol('resn HOH'));
    same(parseChimeraX('/D & ligand'), parsePyMol('chain D and organic'));
    expect(count(run(parseChimeraX(':759')))).toBe(loop((i) => t.resSeq[i] === 759)); // a residue NUMBER, as in ChimeraX
    same(parseVMD('chain A and resid 400 to 410 and name CA'), parsePyMol('chain A and resi 400-410 and name CA'));
    same(parseVMD('resname 759'), parsePyMol('resn 759'));
    same(parseVMD('water'), parsePyMol('solvent'));
    same(parseVMD('protein and element S'), parsePyMol('polymer and elem S'));
    same(parseVMD('resid 400 405 410'), parsePyMol('resi 400+405+410'));
  });

  it('keywords, boolean operators', () => {
    same(parseChimeraX('ligand | solvent'), parsePyMol('organic or solvent'));
    same(parseChimeraX('protein & ~backbone'), parsePyMol('polymer and not backbone'));
    same(parseChimeraX('/A & protein'), parsePyMol('chain A and polymer'));
    same(parseVMD('protein and not backbone'), parsePyMol('polymer and not backbone'));
    same(parseVMD('not (chain A or chain B)'), parsePyMol('not (chain A or chain B)'));
    same(parseVMD('protein and sidechain'), parsePyMol('polymer and sidechain'));
    same(parseVMD('noh'), parsePyMol('all')); // 5T35 deposits no hydrogens
  });

  it('distance selections: zones, within, exwithin, same residue as', () => {
    same(parseChimeraX('(/D & ligand) @<4'), parsePyMol('within 4 of (chain D and resn 759)'));
    same(parseVMD('within 4 of (chain D and resname 759)'), parsePyMol('within 4 of (chain D and resn 759)'));
    same(parseVMD('exwithin 4 of (chain D and resname 759)'), parsePyMol('(chain D and resn 759) around 4'));
    same(parseVMD('same residue as (protein and within 4 of (chain D and resname 759))'), parsePyMol('byres (polymer within 4 of (chain D and resn 759))'));
    same(parseChimeraX('(/D & ligand) :<4'), parsePyMol('byres (within 4 of (chain D and resn 759))'));
  });

  it('reject unsupported syntax by name', () => {
    expect(() => parseChimeraX('/A@@bfactor>20')).toThrow(/attribute selectors/);
    expect(() => parseChimeraX('hbonds')).toThrow(/ChimeraX keyword "hbonds"/);
    expect(() => parseVMD('beta > 20')).toThrow(/VMD keyword "beta"/);
    expect(() => parseVMD('same chain as protein')).toThrow(/Only "same residue as"/);
    expect(() => parseVMD('resid')).toThrow(/ends too early|at least one value/);
  });
});

describe('dialect blocks inside the main selection language', () => {
  const ctx = () => ({ universe: Array.from({ length: t.n }, (_, i) => i), atoms: sel });

  it('parse with their text kept verbatim, and round-trip through canonical text', () => {
    const ast = parseSelection('pymol{chain A and resi 400-410} and not vmd{name CA}');
    expect(ast).toMatchObject({ type: 'and', left: { type: 'dialect', dialect: 'pymol', text: 'chain A and resi 400-410' }, right: { type: 'not', expr: { type: 'dialect', dialect: 'vmd' } } });
    const r = resolveSelection('PyMOL{ chain A }', ctx());
    expect(r.canonical).toBe('pymol{chain A}');
    expect(r.label).toBe('PyMOL selection "chain A"');
  });

  it('combine with other terms and evaluate against the atom table', () => {
    const r = resolveSelection('pymol{chain A} and not pymol{name CA}', ctx());
    expect(r.ok).toBe(true);
    expect(r.atoms.size).toBe(loop((i) => t.chain[i] === 'A' && t.atomName[i] !== 'CA'));
    expect(resolveSelection('chimerax{ligand} or vmd{water}', ctx()).atoms.size).toBe(138 + 86);
  });

  it('report errors at the right character, counted from the start of the whole expression', () => {
    const src = 'pymol{chain A} and vmd{bogus 5}';
    try { parseSelection(src); expect.unreachable(); } catch (e) {
      expect(e).toBeInstanceOf(ParseError);
      expect((e as ParseError).message).toContain('VMD keyword "bogus"');
      expect(src.slice((e as ParseError).pos.start, (e as ParseError).pos.end)).toBe('bogus');
    }
    expect(() => parseSelection('pymol{chain A')).toThrow(/Unterminated/);
  });

  it('say so when there is no structure, and warn when nothing matches', () => {
    const none = resolveSelection('pymol{chain A}', { universe: [0, 1, 2] });
    expect(none.ok).toBe(false);
    expect(none.issues[0]!.message).toMatch(/needs a loaded structure/);
    const empty = resolveSelection('pymol{chain Z}', ctx());
    expect(empty.ok).toBe(true);
    expect(empty.issues[0]).toMatchObject({ severity: 'warning', message: expect.stringContaining('matched no atoms') });
  });
});
