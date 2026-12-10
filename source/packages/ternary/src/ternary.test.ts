import { beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { matchSmarts, perceive, splitProtac, type RDKit } from '@vizu/chem';
import { assignTernaryRoles, type AtomRec, type ChainMeta, type LigandAtom, type PartRole } from './index';

// ---------------- synthetic geometry ----------------
/** A small blob of "atoms" for a chain, centred at (cx,cy,cz). */
const blob = (chain: string, cx: number, cy = 0, cz = 0, n = 60): AtomRec[] =>
  Array.from({ length: n }, (_, i) => ({ chain, resSeq: Math.floor(i / 6) + 1, comp: 'ALA', x: cx + (i % 5) * 1.2, y: cy + (Math.floor(i / 5) % 4) * 1.2, z: cz + (i % 3) * 1.2 }));
const lig = (role: PartRole, x: number, n = 12): LigandAtom[] => Array.from({ length: n }, (_, i) => ({ role, x: x + (i % 4) * 1.0, y: 1 + (i % 3), z: 1 + Math.floor(i / 6), }));

describe('assignTernaryRoles (synthetic)', () => {
  const chains: ChainMeta[] = [{ id: 'P', description: 'target' }, { id: 'E', description: 'ligase' }, { id: 'X', description: 'far away' }];

  it('finds POI by the warhead and E3 by the E3 ligand, not by name or order', () => {
    // E3 ligand sits at x~0, warhead at x~10: chain E at x~0, chain P at x~10, X far away
    const protein = [...blob('X', 100), ...blob('E', 0), ...blob('P', 10)];
    const ligand = [...lig('e3-ligand', 0), ...lig('linker', 5, 6), ...lig('warhead', 10)];
    const r = assignTernaryRoles(protein, ligand, chains);
    expect(r.status).toBe('ternary');
    expect(r.poi).toBe('P');
    expect(r.e3).toBe('E');
    expect(r.chains.find((c) => c.id === 'X')!.role).toBe('other');
    expect(r.chains.find((c) => c.id === 'P')!.contacts.warhead).toBeGreaterThan(8);
  });

  it('swapping the geometry swaps the roles (roles follow contacts)', () => {
    const protein = [...blob('E', 10), ...blob('P', 0)];
    const ligand = [...lig('e3-ligand', 10), ...lig('warhead', 0)];
    const r = assignTernaryRoles(protein, ligand, chains);
    expect(r.poi).toBe('P');
    expect(r.e3).toBe('E');
    const flipped = assignTernaryRoles(protein, [...lig('e3-ligand', 0), ...lig('warhead', 10)], chains);
    expect(flipped.poi).toBe('E');
    expect(flipped.e3).toBe('P');
  });

  it('does not add a symmetry copy of an included molecule as a partner (same description)', () => {
    // E touches its own copy E2 (same molecule) and a real partner Q
    const protein = [...blob('E', 0), ...blob('Q', 5.5), ...blob('E2', 0, 5.5), ...blob('P', 20)];
    const ligand = [...lig('e3-ligand', 0), ...lig('warhead', 20)];
    const meta: ChainMeta[] = [{ id: 'E', description: 'ligase' }, { id: 'E2', description: 'ligase' }, { id: 'Q', description: 'elongin' }, { id: 'P', description: 'target' }];
    const r = assignTernaryRoles(protein, ligand, meta);
    expect(r.e3Partners).toEqual(['Q']);
    expect(r.chains.find((c) => c.id === 'E2')!.role).toBe('other');
    expect(r.notes.join(' ')).toMatch(/further copies/);
  });

  it('is binary when only one protein touches the degrader, and none when nothing does', () => {
    const one = assignTernaryRoles(blob('P', 10), [...lig('warhead', 10), ...lig('e3-ligand', 60)], chains);
    expect(one.status).toBe('binary');
    expect(one.poi).toBe('P');
    expect(one.e3).toBeUndefined();
    expect(one.notes.join(' ')).toMatch(/no E3 ligase/);
    const none = assignTernaryRoles(blob('P', 200), lig('warhead', 0), chains);
    expect(none.status).toBe('none');
    expect(none.notes.join(' ')).toMatch(/enough contacts/);
  });

  it('adds E3 partner chains by contact, but never through the POI', () => {
    // E at 0, partner Q touching E (x~6), POI P at 20 touching the warhead, R touching only P
    const protein = [...blob('E', 0), ...blob('Q', 5.5), ...blob('P', 20), ...blob('R', 25.5)];
    const ligand = [...lig('e3-ligand', 0), ...lig('warhead', 20)];
    const r = assignTernaryRoles(protein, ligand, [...chains, { id: 'Q', description: 'elongin' }, { id: 'R', description: 'poi partner' }]);
    expect(r.e3Partners).toEqual(['Q']);
    expect(r.chains.find((c) => c.id === 'R')!.role).toBe('other'); // touches the POI, not the E3
  });

  it('reports the POI-E3 interface, or says the proteins do not touch', () => {
    const touching = assignTernaryRoles([...blob('E', 0), ...blob('P', 4)], [...lig('e3-ligand', 0), ...lig('warhead', 4)], chains);
    expect(touching.interface.atomPairs).toBeGreaterThan(0);
    expect(touching.interface.poi.length).toBeGreaterThan(0);
    expect(touching.interface.e3.length).toBeGreaterThan(0);
    const apart = assignTernaryRoles([...blob('E', 0), ...blob('P', 40)], [...lig('e3-ligand', 0, 12), ...lig('warhead', 40)], chains);
    expect(apart.status).toBe('ternary');
    expect(apart.interface.atomPairs).toBe(0);
    expect(apart.notes.join(' ')).toMatch(/do not touch each other/);
  });

  it('honours the thresholds', () => {
    const protein = [...blob('E', 0), ...blob('P', 10)];
    const ligand = [...lig('e3-ligand', 0, 3), ...lig('warhead', 10, 3)]; // few atoms -> few contacts
    expect(assignTernaryRoles(protein, ligand, chains, { minLigandContacts: 10_000 }).status).toBe('none');
    expect(assignTernaryRoles(protein, ligand, chains, { minLigandContacts: 1 }).status).toBe('ternary');
  });
});

// ---------------- real data: PDB 5T35, the MZ1 ternary complex ----------------
describe('assignTernaryRoles on PDB 5T35 (BRD4-BD2 : MZ1 : VHL:ElonginB:ElonginC)', () => {
  const require = createRequire(import.meta.url);
  const fixtures = path.resolve(__dirname, '../../../tests/fixtures');
  let R: RDKit;
  let protein: AtomRec[] = [];
  let chains: ChainMeta[] = [];
  /** entity id of each chain, straight from the PDB's own annotation (independent of our geometry) */
  const entityOf = new Map<string, string>();
  const entityDesc = new Map<string, string>();

  beforeAll(async () => {
    const dist = path.dirname(require.resolve('@rdkit/rdkit'));
    R = await (require('@rdkit/rdkit') as (o: unknown) => Promise<RDKit>)({ locateFile: (f: string) => path.join(dist, f) });

    const bcif = await import('molstar/lib/mol-io/reader/cif/binary/parser.js');
    const parsed = await bcif.parseCifBinary(new Uint8Array(fs.readFileSync(path.join(fixtures, '5t35.bcif')))).run();
    if (parsed.isError) throw new Error(parsed.message);
    const data = parsed.result.blocks[0]!;
    const col = (cat: string, name: string) => data.categories[cat]!.getField(name)!;
    const ent = data.categories.entity!;
    for (let i = 0; i < ent.rowCount; i++) entityDesc.set(col('entity', 'id').str(i), col('entity', 'pdbx_description').str(i));
    const n = data.categories.atom_site!.rowCount;
    const [asym, eid, comp, seq, sym, x, y, z] = ['label_asym_id', 'label_entity_id', 'label_comp_id', 'auth_seq_id', 'type_symbol', 'Cartn_x', 'Cartn_y', 'Cartn_z'].map((f) => col('atom_site', f));
    const entityType = new Map<string, string>();
    for (let i = 0; i < ent.rowCount; i++) entityType.set(col('entity', 'id').str(i), col('entity', 'type').str(i));
    for (let i = 0; i < n; i++) {
      entityOf.set(asym!.str(i), eid!.str(i));
      if (entityType.get(eid!.str(i)) !== 'polymer' || sym!.str(i) === 'H') continue;
      protein.push({ chain: asym!.str(i), resSeq: seq!.int(i), comp: comp!.str(i), x: x!.float(i), y: y!.float(i), z: z!.float(i) });
    }
    chains = [...new Set(protein.map((p) => p.chain))].map((id) => ({ id, description: entityDesc.get(entityOf.get(id)!) ?? '' }));
  }, 60_000);

  /** the ligand pose from the RCSB model server for one copy, with parts from OUR splitter */
  const ligandFor = (sdf: string): LigandAtom[] => {
    const molblock = fs.readFileSync(path.join(fixtures, sdf), 'utf8').split('\n').slice(0, 200).join('\n').replace(/M {2}END[\s\S]*/, 'M  END\n');
    const input = { format: 'molblock' as const, data: molblock };
    const mol = perceive(R, input);
    const split = splitProtac(mol, (s) => matchSmarts(R, input, s).matches);
    expect(split.status).toBe('ok');
    const xyz = molblock.split('\n').slice(4, 4 + mol.atoms.length).map((l) => [Number(l.slice(0, 10)), Number(l.slice(10, 20)), Number(l.slice(20, 30))] as const);
    const out: LigandAtom[] = [];
    for (const p of split.parts) for (const a of p.atoms) out.push({ x: xyz[a]![0], y: xyz[a]![1], z: xyz[a]![2], role: p.role as PartRole });
    return out;
  };

  it.each([
    ['5t35-lig-I.sdf', { poi: 'A', e3: 'D', partners: ['B', 'C'] }],
    ['5t35-lig-J.sdf', { poi: 'E', e3: 'H', partners: ['F', 'G'] }],
  ])('%s: contacts reproduce the PDB entity annotation for both copies of the complex', (sdf, want) => {
    const r = assignTernaryRoles(protein, ligandFor(sdf), chains);
    expect(r.status).toBe('ternary');
    // geometry-derived roles ...
    expect(r.poi).toBe(want.poi);
    expect(r.e3).toBe(want.e3);
    expect([...r.e3Partners].sort()).toEqual(want.partners);
    // ... agree with the PDB's own entity descriptions (independent ground truth)
    expect(entityDesc.get(entityOf.get(r.poi!)!)).toMatch(/Bromodomain-containing protein 4/);
    expect(entityDesc.get(entityOf.get(r.e3!)!)).toMatch(/Von Hippel-Lindau/);
    expect(r.e3Partners.map((c) => entityDesc.get(entityOf.get(c)!)).sort()).toEqual([
      'Transcription elongation factor B polypeptide 1', 'Transcription elongation factor B polypeptide 2',
    ]);
    // the other copy of the complex is not pulled in
    expect(r.chains.filter((c) => c.role === 'other').length).toBe(4);
  });

  it('finds a real POI-E3 interface and residues for each ligand part', () => {
    const r = assignTernaryRoles(protein, ligandFor('5t35-lig-I.sdf'), chains);
    expect(r.interface.atomPairs).toBeGreaterThan(20);
    expect(r.interface.poi.length).toBeGreaterThanOrEqual(3);
    expect(r.interface.e3.length).toBeGreaterThanOrEqual(3);
    expect(r.interface.poi.every((x) => x.chain === 'A')).toBe(true);
    expect(r.interface.e3.every((x) => x.chain === 'D')).toBe(true);
    // the warhead sits in the bromodomain pocket and the E3 ligand in VHL
    expect(r.ligandResidues.warhead!.every((x) => x.chain === 'A' || x.chain === 'D')).toBe(true);
    expect(r.ligandResidues.warhead!.filter((x) => x.chain === 'A').length).toBeGreaterThan(5);
    expect(r.ligandResidues['e3-ligand']!.filter((x) => x.chain === 'D').length).toBeGreaterThan(5);
    // known BRD4 BD2 acetyl-lysine-site residue Asn433 contacts the warhead (conserved Asn of the bromodomain)
    expect(r.ligandResidues.warhead!.some((x) => x.chain === 'A' && x.comp === 'ASN')).toBe(true);
  });
});
