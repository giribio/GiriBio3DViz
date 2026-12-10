# Peptide perception and HELM

`perceivePeptide` (src/peptide.ts) reads a peptide from a molecule's graph: residues, D or L, N-methylation, termini,
disulfides, head-to-tail rings, and a HELM string. `parseHelm` / `parseSequence` / `peptideSmiles` go the other way
(sequence or HELM to a SMILES). The side-chain table is built at start-up by running the same code on the 20 standard
amino acids, so the table cannot disagree with the code.

## Checked on

Six peptide drugs from ChEMBL (src/peptide-fixtures.ts, formulas confirmed against the published ones):

| Drug | What is checked |
|---|---|
| oxytocin | `CYIQNCPLG`, C-terminal amide, disulfide 1-6, exact HELM string |
| linaclotide | `CCEYCCNPACTGCY`, three disulfides 1-6, 2-10, 5-13, free acid |
| cyclosporine A | head-to-tail ring of 11, exactly 7 N-methylated residues, one D-Ala, order `XXGLVLAaLLV` up to rotation (MeBmt and Abu are flagged X) |
| degarelix | acetylated N-terminus, C-terminal D-Ala amide, ten residues, non-standard residues flagged |
| eptifibatide | the residues after the mercaptopropionyl cap are read (`XGDWPC`); the cap is reported as an "other" N-terminus |
| glutathione | the gamma-peptide bond is not read as a backbone: the molecule is reported as separate chains, with a note |

Plus: all 20 standard residues read back as themselves inside Gly-X-Gly, in L and D form; round trips
HELM to SMILES to perception for oxytocin, a cyclic RGD peptide, a capped peptide with D and N-methyl residues, and a
three-disulfide peptide. Drugs that are not peptides (aspirin, imatinib, thalidomide, glycine alone) give "not a peptide".

## Limits

- Non-standard residues are not named, only flagged `X`: no ornithine, hydroxyproline, norleucine, selenocysteine, no
  beta- or gamma-amino acids. Their D/L is not reported.
- HELM covers one PEPTIDE chain with natural residues, `[dX]`, `[meX]`, `[ac]`, `[am]`, a head-to-tail ring and cysteine
  R3-R3 bridges. No RNA/CHEM polymers, no other monomer names, no groups or annotations.
- Isopeptide / lactam / thioether-stapled links are reported as separate chains or branches, not as sequence.
- The chemistry engine refuses structures above 500 atoms, so peptides longer than roughly 40 residues cannot be read.
- D/L comes from RDKit's CIP label of the alpha carbon. A molecule drawn without stereo gives "?" and no L/D.
