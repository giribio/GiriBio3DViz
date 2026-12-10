/**
 * Real structures retrieved from ChEMBL (EMBL-EBI) on 2026-11-09 via compound_search.
 * SMILES are copied verbatim from ChEMBL; nothing here was written from memory.
 * `e3` / `poi` are the recruited ligase and target as described in the literature for these
 * named compounds (annotation, not from ChEMBL).
 */
export interface DegraderFixture {
  name: string;
  chembl: string;
  smiles: string;
  e3: 'CRBN' | 'VHL';
  poi: string;
}

export const PROTACS: DegraderFixture[] = [
  { name: 'ARV-110 (bavdegalutamide)', chembl: 'CHEMBL4862963', e3: 'CRBN', poi: 'AR',
    smiles: 'N#Cc1ccc(O[C@H]2CC[C@H](NC(=O)c3ccc(N4CCC(CN5CCN(c6cc7c(cc6F)C(=O)N(C6CCC(=O)NC6=O)C7=O)CC5)CC4)nn3)CC2)cc1Cl' },
  { name: 'MZ1', chembl: 'CHEMBL4226570', e3: 'VHL', poi: 'BRD4',
    smiles: 'Cc1ncsc1-c1ccc(CNC(=O)[C@@H]2C[C@@H](O)CN2C(=O)[C@@H](NC(=O)COCCOCCOCCNC(=O)C[C@@H]2N=C(c3ccc(Cl)cc3)c3c(sc(C)c3C)-n3c(C)nnc32)C(C)(C)C)cc1' },
  { name: 'ARV-471 (vepdegestrant)', chembl: 'CHEMBL5095210', e3: 'CRBN', poi: 'ER',
    smiles: 'O=C1CC[C@H](N2Cc3cc(N4CCN(CC5CCN(c6ccc([C@@H]7c8ccc(O)cc8CC[C@@H]7c7ccccc7)cc6)CC5)CC4)ccc3C2=O)C(=O)N1' },
  { name: 'KT-474', chembl: 'CHEMBL5569030', e3: 'CRBN', poi: 'IRAK4',
    smiles: 'Cn1c(=O)n(C2CCC(=O)NC2=O)c2cccc(C#CCOC3CCN(C[C@H]4CC[C@H](n5cc(NC(=O)c6cnn7ccc(N8C[C@H]9C[C@@H]8CO9)nc67)c(C(F)F)n5)CC4)CC3)c21' },
  { name: 'NX-2127 (zelebrudomide)', chembl: 'CHEMBL5435454', e3: 'CRBN', poi: 'BTK',
    smiles: 'NC(=O)c1ncc(N2CCCCC2)nc1Nc1ccc(C2CCN(C[C@H]3CCN(c4ccc5c(c4)C(=O)N(C4CCC(=O)NC4=O)C5=O)C3)CC2)cc1' },
  { name: 'dBET6', chembl: 'CHEMBL4303781', e3: 'CRBN', poi: 'BRD4',
    smiles: 'Cc1sc2c(c1C)C(c1ccc(Cl)cc1)=N[C@@H](CC(=O)NCCCCCCCCNC(=O)COc1cccc3c1C(=O)N(C1CCC(=O)NC1=O)C3=O)c1nnc(C)n1-2' },
  { name: 'ACBI1', chembl: 'CHEMBL4748407', e3: 'VHL', poi: 'SMARCA2/4',
    smiles: 'Cc1ncsc1-c1ccc(CNC(=O)[C@@H]2C[C@@H](O)CN2C(=O)[C@@H](NC(=O)C2(F)CC2)C(C)(C)C)c(OCCOc2ccc(CN3CCN(c4cc(-c5ccccc5O)nnc4N)CC3)cc2)c1' },
];

/** Not degraders: must NOT be split as PROTACs. */
export const CONTROLS = {
  thalidomide: { chembl: 'CHEMBL468', smiles: 'O=C1CCC(N2C(=O)c3ccccc3C2=O)C(=O)N1' },
  pomalidomide: { chembl: 'CHEMBL43452', smiles: 'Nc1cccc2c1C(=O)N(C1CCC(=O)NC1=O)C2=O' },
  lenalidomide: { chembl: 'CHEMBL848', smiles: 'Nc1cccc2c1CN(C1CCC(=O)NC1=O)C2=O' },
  jq1: { chembl: 'CHEMBL1957266', smiles: 'Cc1sc2c(c1C)C(c1ccc(Cl)cc1)=N[C@@H](CC(=O)OC(C)(C)C)c1nnc(C)n1-2' },
  imatinib: { chembl: 'CHEMBL941', smiles: 'Cc1ccc(NC(=O)c2ccc(CN3CCN(C)CC3)cc2)cc1Nc1nccc(-c2cccnc2)n1' },
} as const;
