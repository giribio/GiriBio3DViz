/**
 * Peptide drugs retrieved from ChEMBL (EMBL-EBI, CC BY-SA 3.0) on 2026-11-19 via its REST API (molecule/<id>.json);
 * SMILES verbatim as ChEMBL's canonical_smiles. Each molecular formula was computed from the SMILES and equals the
 * published formula of the named drug, which is how the identity of each record was confirmed. `note` describes the
 * peptide from the literature (not from ChEMBL).
 */
export interface PeptideFixture { name: string; chembl: string; formula: string; note: string; smiles: string }

export const PEPTIDES: PeptideFixture[] = [
  { name: 'oxytocin', chembl: 'CHEMBL395429', formula: 'C43H66N12O12S2', note: 'CYIQNCPLG-NH2, disulfide Cys1-Cys6',
    smiles: 'CC[C@H](C)[C@@H]1NC(=O)[C@H](Cc2ccc(O)cc2)NC(=O)[C@@H](N)CSSC[C@@H](C(=O)N2CCC[C@H]2C(=O)N[C@@H](CC(C)C)C(=O)NCC(N)=O)NC(=O)[C@H](CC(N)=O)NC(=O)[C@H](CCC(N)=O)NC1=O' },
  { name: 'linaclotide', chembl: 'CHEMBL3301675', formula: 'C59H79N15O21S6', note: 'CCEYCCNPACTGCY, disulfides 1-6, 2-10, 5-13',
    smiles: 'C[C@@H]1NC(=O)[C@@H]2CCCN2C(=O)[C@H](CC(N)=O)NC(=O)[C@@H]2CSSC[C@H](N)C(=O)N[C@H]3CSSC[C@H](NC1=O)C(=O)N[C@@H]([C@@H](C)O)C(=O)NCC(=O)N[C@H](C(=O)N[C@@H](Cc1ccc(O)cc1)C(=O)O)CSSC[C@H](NC(=O)[C@H](Cc1ccc(O)cc1)NC(=O)[C@H](CCC(=O)O)NC3=O)C(=O)N2' },
  { name: 'eptifibatide', chembl: 'CHEMBL1174', formula: 'C35H49N11O9S2', note: 'cyclic: Mpa-hArg-Gly-Asp-Trp-Pro-Cys-NH2 (non-standard residues)',
    smiles: 'N=C(N)NCCCC[C@@H]1NC(=O)CCSSC[C@@H](C(N)=O)NC(=O)[C@@H]2CCCN2C(=O)[C@H](Cc2c[nH]c3ccccc23)NC(=O)[C@H](CC(=O)O)NC(=O)CNC1=O' },
  { name: 'cyclosporine A', chembl: 'CHEMBL160', formula: 'C62H111N11O12', note: 'cyclic undecapeptide, N-methylated, D-Ala',
    smiles: 'C/C=C/C[C@@H](C)[C@@H](O)[C@H]1C(=O)N[C@@H](CC)C(=O)N(C)CC(=O)N(C)[C@@H](CC(C)C)C(=O)N[C@@H](C(C)C)C(=O)N(C)[C@@H](CC(C)C)C(=O)N[C@@H](C)C(=O)N[C@H](C)C(=O)N(C)[C@@H](CC(C)C)C(=O)N(C)[C@@H](CC(C)C)C(=O)N(C)[C@@H](C(C)C)C(=O)N1C' },
  { name: 'degarelix', chembl: 'CHEMBL415606', formula: 'C82H103ClN18O16', note: 'Ac-capped, D-amino acids and non-standard residues, C-terminal D-Ala-NH2',
    smiles: 'CC(=O)N[C@H](Cc1ccc2ccccc2c1)C(=O)N[C@H](Cc1ccc(Cl)cc1)C(=O)N[C@H](Cc1cccnc1)C(=O)N[C@@H](CO)C(=O)N[C@@H](Cc1ccc(NC(=O)[C@@H]2CC(=O)NC(=O)N2)cc1)C(=O)N[C@H](Cc1ccc(NC(N)=O)cc1)C(=O)N[C@@H](CC(C)C)C(=O)N[C@@H](CCCCNC(C)C)C(=O)N1CCC[C@H]1C(=O)N[C@H](C)C(N)=O' },
  { name: 'glutathione', chembl: 'CHEMBL1543', formula: 'C10H17N3O6S', note: 'gamma-Glu-Cys-Gly (side-chain peptide bond)',
    smiles: 'N[C@@H](CCC(=O)N[C@@H](CS)C(=O)NCC(=O)O)C(=O)O' },
];
