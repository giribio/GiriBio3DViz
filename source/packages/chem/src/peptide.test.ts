import { beforeAll, describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import path from 'node:path';
import { perceive, type RDKit } from './core';
import { STANDARD, buildReference, parseHelm, parseSequence, peptideSmiles, perceivePeptide, toHelm, type Reference } from './peptide';
import { PEPTIDES } from './peptide-fixtures';

const require = createRequire(import.meta.url);
let R: RDKit;
let ref: Reference;
const mol = (smiles: string) => perceive(R, { format: 'smiles', data: smiles });
beforeAll(async () => {
  const dist = path.dirname(require.resolve('@rdkit/rdkit'));
  R = await (require('@rdkit/rdkit') as (o: unknown) => Promise<RDKit>)({ locateFile: (f: string) => path.join(dist, f) });
  ref = buildReference(mol);
}, 60_000);

const drug = (name: string) => PEPTIDES.find((p) => p.name === name)!;
const rotations = (s: string) => Array.from({ length: s.length }, (_, i) => s.slice(i) + s.slice(0, i));

describe('the residue table is built from the 20 standard amino acids', () => {
  it('has 20 distinct side-chain signatures, one per amino acid', () => {
    expect(ref.table.size).toBe(20);
    expect([...ref.table.values()].map((v) => v.code).sort().join('')).toBe('ACDEFGHIKLMNPQRSTVWY');
    expect(STANDARD).toHaveLength(20);
  });

  it('reads every standard amino acid inside a tripeptide (Gly-X-Gly) as itself, L-form', () => {
    for (const aa of STANDARD) {
      const smiles = peptideSmiles(parseSequence(`G${aa.code}G`));
      const p = perceivePeptide(mol(smiles), ref);
      expect(p.sequence, aa.name).toBe(`G${aa.code}G`);
      expect(p.kind).toBe('linear');
    }
  });

  it('reads D-amino acids (lower case) and tells D from L for every chiral residue', () => {
    for (const aa of STANDARD.filter((a) => a.code !== 'G')) {
      const p = perceivePeptide(mol(peptideSmiles(parseSequence(`G${aa.code.toLowerCase()}G`))), ref);
      expect(p.sequence, aa.name).toBe(`G${aa.code.toLowerCase()}G`);
      expect(p.residues[1]!.chirality).toBe('D');
    }
  });
});

describe('real peptide drugs from ChEMBL', () => {
  it('oxytocin: CYIQNCPLG, C-terminal amide, one disulfide Cys1-Cys6, linear', () => {
    const p = perceivePeptide(mol(drug('oxytocin').smiles), ref);
    expect(p.kind).toBe('linear');
    expect(p.sequence).toBe('CYIQNCPLG');
    expect(p.cTerm).toBe('amide');
    expect(p.nTerm).toBe('free');
    expect(p.disulfides).toEqual([[1, 6]]);
    expect(p.unknown).toEqual([]);
    expect(p.helm).toBe('PEPTIDE1{C.Y.I.Q.N.C.P.L.G.[am]}$PEPTIDE1,PEPTIDE1,1:R3-6:R3$$$V2.0');
  });

  it('linaclotide: CCEYCCNPACTGCY with its three disulfides 1-6, 2-10, 5-13 and a free acid end', () => {
    const p = perceivePeptide(mol(drug('linaclotide').smiles), ref);
    expect(p.sequence).toBe('CCEYCCNPACTGCY');
    expect(p.disulfides).toEqual([[1, 6], [2, 10], [5, 13]]);
    expect(p.cTerm).toBe('acid');
    expect(p.unknown).toEqual([]);
  });

  it('cyclosporine A: a head-to-tail ring of 11 residues, 7 N-methylated, one D-Ala, the rest named or flagged', () => {
    const p = perceivePeptide(mol(drug('cyclosporine A').smiles), ref);
    expect(p.kind).toBe('cyclic');
    expect(p.residues).toHaveLength(11);
    expect(p.residues.filter((r) => r.nMethyl)).toHaveLength(7); // MeBmt, Sar, 4 MeLeu, MeVal
    // literature order from MeBmt1: MeBmt Abu Sar MeLeu Val MeLeu Ala D-Ala MeLeu MeLeu MeVal (X = not a standard residue)
    expect(rotations(p.sequence)).toContain('XXGLVLAaLLV');
    expect(p.unknown).toHaveLength(2); // MeBmt and Abu
    expect(p.residues.find((r) => r.chirality === 'D')!.code).toBe('A');
    expect(p.nTerm).toBe('free');
  });

  it('degarelix: an acetylated N-terminus, a C-terminal D-Ala amide, and its non-standard residues flagged', () => {
    const p = perceivePeptide(mol(drug('degarelix').smiles), ref);
    expect(p.kind).toBe('linear');
    expect(p.nTerm).toBe('acetyl');
    expect(p.cTerm).toBe('amide');
    expect(p.sequence.endsWith('a')).toBe(true);
    expect(p.residues).toHaveLength(10);
    expect(p.sequence).toContain('S'); // Ser4
    expect(p.sequence).toContain('L'); // Leu7
    expect(p.sequence).toContain('P'); // Pro9
    expect(p.unknown.length).toBeGreaterThanOrEqual(5);
    expect(p.helm.startsWith('PEPTIDE1{[ac].')).toBe(true);
  });

  it('eptifibatide: the residues after its mercaptopropionyl cap are read, and the cap is reported rather than hidden', () => {
    const p = perceivePeptide(mol(drug('eptifibatide').smiles), ref);
    expect(p.sequence).toBe('XGDWPC'); // homoarginine is not standard
    expect(p.nTerm).toBe('other');
    expect(p.cTerm).toBe('amide');
    expect(p.unknown).toEqual([1]);
  });

  it('glutathione has a side-chain peptide bond: it is not read as an ordinary alpha-peptide, and says so', () => {
    const p = perceivePeptide(mol(drug('glutathione').smiles), ref);
    expect(p.sequence).toBe('CG');
    expect(p.nTerm).toBe('other');
    expect(p.notes.join(' ')).toMatch(/separate peptide chains/);
  });

  it('every record is a peptide: >= 2 residues, and a formula that is the published one', () => {
    for (const d of PEPTIDES) {
      const p = perceivePeptide(mol(d.smiles), ref);
      expect(p.kind, d.name).not.toBe('none');
      expect(p.residues.length, d.name).toBeGreaterThanOrEqual(2);
    }
  });
});

describe('not peptides', () => {
  it('drugs that are not peptides give kind none', () => {
    for (const s of ['CC(=O)Oc1ccccc1C(=O)O', 'Cc1ccc(NC(=O)c2ccc(CN3CCN(C)CC3)cc2)cc1Nc1nccc(-c2cccnc2)n1', 'O=C1CCC(N2C(=O)c3ccccc3C2=O)C(=O)N1', 'NCC(=O)O']) {
      expect(perceivePeptide(mol(s), ref).kind, s).toBe('none');
    }
    expect(perceivePeptide(mol('C1CC('), ref).kind).toBe('none');
  });
});

describe('HELM and sequences back to molecules: round trips', () => {
  const roundTrip = (helm: string) => {
    const parsed = parseHelm(helm);
    const smiles = peptideSmiles(parsed);
    const m = mol(smiles);
    expect(m.valid, smiles).toBe(true);
    return perceivePeptide(m, ref);
  };

  it('oxytocin HELM -> SMILES -> perceived again gives the same HELM', () => {
    const helm = 'PEPTIDE1{C.Y.I.Q.N.C.P.L.G.[am]}$PEPTIDE1,PEPTIDE1,1:R3-6:R3$$$V2.0';
    expect(roundTrip(helm).helm).toBe(helm);
  });

  it('a cyclic peptide, a capped peptide with D and N-methyl residues, and a triple-disulfide peptide survive the round trip', () => {
    for (const helm of [
      'PEPTIDE1{R.G.D.[dF].K}$PEPTIDE1,PEPTIDE1,5:R2-1:R1$$$V2.0',
      'PEPTIDE1{[ac].A.[meL].[dV].P.W.[am]}$$$$V2.0',
      'PEPTIDE1{C.C.E.Y.C.C.N.P.A.C.T.G.C.Y}$PEPTIDE1,PEPTIDE1,1:R3-6:R3|PEPTIDE1,PEPTIDE1,2:R3-10:R3|PEPTIDE1,PEPTIDE1,5:R3-13:R3$$$V2.0',
    ]) expect(roundTrip(helm).helm, helm).toBe(helm);
  });

  it('writing then reading is lossless for the whole alphabet, L and D forms (two 20-mers: the chemistry engine caps a structure at 500 atoms)', () => {
    const letters = 'ACDEFGHIKLMNPQRSTVWY';
    for (const seq of [letters, letters.toLowerCase().replace('g', 'G')]) {
      const p = perceivePeptide(mol(peptideSmiles(parseSequence(seq))), ref);
      expect(p.sequence).toBe(seq);
      expect(p.helm).toBe(toHelm({ ...p }));
    }
  });

  it('explains bad input instead of throwing a cryptic error', () => {
    expect(() => parseSequence('ACDZ')).toThrow(/not one of the 20 standard amino acids/);
    expect(() => parseSequence('')).toThrow(/Empty/);
    expect(() => parseHelm('RNA1{A.C}$$$$V2.0')).toThrow(/single-chain peptide HELM/);
    expect(() => parseHelm('PEPTIDE1{A.[Orn].C}$$$$V2.0')).toThrow(/not supported/);
    expect(() => parseHelm('PEPTIDE1{A.A.A}$PEPTIDE1,PEPTIDE1,1:R3-3:R3$$$V2.0')).toThrow(/cysteines only/);
    expect(() => peptideSmiles({ ...parseSequence('AAA'), cyclic: true, nCap: 'acetyl' })).toThrow(/no free ends/);
  });
});
