/**
 * Antibody-drug-conjugate drug-linkers and payloads, retrieved from ChEMBL (EMBL-EBI, CC BY-SA 3.0) on 2026-11-18
 * through its REST API (molecule/<id>.json). SMILES are copied verbatim as ChEMBL's canonical_smiles; nothing here
 * was written from memory. `family`, `kind` and `note` are annotations from the literature about what each named
 * compound is, not from ChEMBL. Identities were checked by molecular formula: vedotin contains MMAE (C39H67N5O7) and
 * mafodotin contains MMAF (C39H65N5O8); the two free auristatins here are close analogues, not MMAE/MMAF.
 */
export interface ConjugateFixture {
  name: string;
  chembl: string;
  smiles: string;
  /** payload class the compound carries */
  family: 'auristatin' | 'maytansinoid' | 'camptothecin' | 'enediyne';
  /** linker-payload: a payload with a linker and/or conjugation handle; payload: the free cytotoxin */
  kind: 'linker-payload' | 'payload';
  note: string;
}

export const CONJUGATES: ConjugateFixture[] = [
  { name: 'vedotin (MC-VC-PAB-MMAE)', chembl: 'CHEMBL4594216', family: 'auristatin', kind: 'linker-payload', note: 'maleimide + val-cit + PAB',
    smiles: 'CC[C@H](C)[C@@H]([C@@H](CC(=O)N1CCC[C@H]1[C@H](OC)[C@@H](C)C(=O)N[C@H](C)[C@@H](O)c1ccccc1)OC)N(C)C(=O)[C@@H](NC(=O)[C@H](C(C)C)N(C)C(=O)OCc1ccc(NC(=O)[C@H](CCCNC(N)=O)NC(=O)[C@@H](NC(=O)CCCCCN2C(=O)CCC2=O)C(C)C)cc1)C(C)C' },
  { name: 'mafodotin (MC-MMAF)', chembl: 'CHEMBL2107813', family: 'auristatin', kind: 'linker-payload', note: 'maleimide, non-cleavable',
    smiles: 'CC[C@H](C)[C@@H]([C@@H](CC(=O)N1CCC[C@H]1[C@H](OC)[C@@H](C)C(=O)N[C@@H](Cc1ccccc1)C(=O)O)OC)N(C)C(=O)[C@@H](NC(=O)[C@H](C(C)C)N(C)C(=O)CCCCCN1C(=O)C=CC1=O)C(C)C' },
  { name: 'deruxtecan (GGFG-DXd)', chembl: 'CHEMBL4594266', family: 'camptothecin', kind: 'linker-payload', note: 'maleimide + GGFG',
    smiles: 'CC[C@@]1(O)C(=O)OCc2c1cc1n(c2=O)Cc2c-1nc1cc(F)c(C)c3c1c2[C@@H](NC(=O)COCNC(=O)CNC(=O)[C@H](Cc1ccccc1)NC(=O)CNC(=O)CNC(=O)CCCCCN1C(=O)CCC1=O)CC3' },
  { name: 'mertansine (DM1)', chembl: 'CHEMBL4802230', family: 'maytansinoid', kind: 'linker-payload', note: 'free thiol',
    smiles: 'COc1cc2cc(c1Cl)N(C)C(=O)C[C@H](OC(=O)[C@H](C)N(C)C(=O)CCS)[C@]1(C)O[C@H]1[C@H](C)[C@@H]1C[C@@](O)(NC(=O)O1)[C@H](OC)/C=C/C=C(\\C)C2' },
  { name: 'soravtansine (sulfo-SPDB-DM4)', chembl: 'CHEMBL3545310', family: 'maytansinoid', kind: 'linker-payload', note: 'disulfide',
    smiles: 'COc1cc2cc(c1Cl)N(C)C(=O)C[C@H](OC(=O)[C@H](C)N(C)C(=O)CCC(C)(C)SSCCC(C(=O)O)S(=O)(=O)O)[C@]1(C)O[C@H]1[C@H](C)[C@@H]1C[C@@](O)(NC(=O)O1)[C@H](OC)/C=C/C=C(\\C)C2' },
  { name: 'calicheamicin', chembl: 'CHEMBL2158306', family: 'enediyne', kind: 'payload', note: 'natural product (trisulfide)',
    smiles: 'CCN[C@H]1CO[C@@H](O[C@H]2[C@H](O[C@H]3C#C/C=C\\C#C[C@]4(O)CC(=O)C(NC(=O)OC)=C3/C4=C\\CSSSC)O[C@H](C)[C@@H](NO[C@H]3C[C@H](O)[C@H](SC(=O)c4c(C)c(I)c(O[C@@H]5O[C@@H](C)[C@H](O)[C@@H](OC)[C@H]5O)c(OC)c4OC)[C@@H](C)O3)[C@@H]2O)C[C@@H]1OC' },
  { name: 'auristatin analogue A', chembl: 'CHEMBL4082989', family: 'auristatin', kind: 'payload', note: 'C40H69N5O7: found by searching ChEMBL for MMAE but one CH2 larger than MMAE (C39H67N5O7), so NOT MMAE',
    smiles: 'CC[C@H](C)[C@@H]([C@@H](CC(=O)N1CCC[C@H]1[C@H](OC)[C@@H](C)C(=O)N[C@H](C)[C@@H](O)c1ccccc1)OC)N(C)C(=O)[C@@H](NC(=O)[C@H](C(C)C)N(C)C)C(C)C' },
  { name: 'auristatin analogue B', chembl: 'CHEMBL5184029', family: 'auristatin', kind: 'payload', note: 'C40H67N5O8: found by searching ChEMBL for MMAF but one CH2 larger than MMAF (C39H65N5O8), so NOT MMAF',
    smiles: 'CC[C@H](C)[C@@H]([C@@H](CC(=O)N1CCC[C@H]1[C@H](OC)[C@@H](C)C(=O)N[C@@H](Cc1ccccc1)C(=O)O)OC)N(C)C(=O)[C@@H](NC(=O)[C@H](C(C)C)N(C)C)C(C)C' },
  { name: 'exatecan', chembl: 'CHEMBL1614650', family: 'camptothecin', kind: 'payload', note: 'free payload',
    smiles: 'CC[C@@]1(O)C(=O)OCc2c1cc1n(c2=O)Cc2c-1nc1cc(F)c(C)c3c1c2[C@@H](N)CC3' },
  { name: 'SN-38 (open-ring carboxylate form)', chembl: 'CHEMBL2074578', family: 'camptothecin', kind: 'payload', note: 'free payload',
    smiles: 'CCc1c2c(nc3ccc(O)cc13)-c1cc([C@@](O)(CC)C(=O)O)c(CO)c(=O)n1C2' },
  { name: 'maytansine', chembl: 'CHEMBL292702', family: 'maytansinoid', kind: 'payload', note: 'free payload',
    smiles: 'COc1cc2cc(c1Cl)N(C)C(=O)C[C@H](OC(=O)[C@H](C)N(C)C(C)=O)[C@]1(C)O[C@H]1[C@H](C)[C@@H]1C[C@@](O)(NC(=O)O1)[C@H](OC)/C=C/C=C(\\C)C2' },
  { name: 'camptothecin', chembl: 'CHEMBL65', family: 'camptothecin', kind: 'payload', note: 'free payload',
    smiles: 'CC[C@@]1(O)C(=O)OCc2c1cc1n(c2=O)Cc2cc3ccccc3nc2-1' },
];
