# ADC drug-linker splitter: what it does and what it was checked on

`splitConjugate` (src/conjugate.ts) splits a payload-linker molecule into payload, cleavable trigger, conjugation handle
and spacer. It is rule-based (SMARTS), like the PROTAC splitter, and runs only when the molecule is not a PROTAC.

## Evidence

12 real structures from ChEMBL (src/conjugate-fixtures.ts, retrieved 2026-11-18, IDs recorded): five drug-linkers
(vedotin, mafodotin, deruxtecan, mertansine, soravtansine), calicheamicin, and six free payloads. Checks in
conjugate.test.ts:

- every atom lands in exactly one part, for all 12;
- the payload family is the published one for all 12; none of the 5 control drugs and 7 PROTACs gets a payload;
- payload sizes agree with the molecular formulas of the known drugs: the payload of vedotin has 51 heavy atoms (MMAE is
  C39H67N5O7), of mafodotin 52 (MMAF C39H65N5O8), of deruxtecan 32 (exatecan C24H22FN3O4), of mertansine and
  soravtansine 45 (maytansine, C34H46ClN3O10, minus its acetyl).

**A mistake caught on the way:** searching ChEMBL for "monomethyl auristatin E" and "monomethyl auristatin F" returned
compounds that are one CH2 larger than MMAE and MMAF (C40H69N5O7, C40H67N5O8). They were first recorded under those
names; the formula check showed they are close analogues, and they are now named as analogues.

## Conventions worth knowing

- ChEMBL draws the thiol-reactive end of vedotin and deruxtecan as a saturated succinimide, and mafodotin's as a
  maleimide, so all of maleimide, succinimide and thiosuccinimide count as the handle.
- The payload ends at the acyl group that links it (N-terminal acyl of an auristatin, the acyl on the N-methylalanine of a
  maytansinoid, the acyl on the ring amine of a camptothecin). That acyl is counted as spacer. Maytansine's own acetyl is
  part of the drug and is not cut (the cut needs an acyl chain of three or more atoms).
- The trisulfide of calicheamicin is part of the payload; a two-sulfur disulfide is a cleavable trigger.

## Not covered

Only four payload families (auristatin, maytansinoid, camptothecin, enediyne). No PBD dimers, duocarmycins,
anthracyclines, amanitin, or radionuclide chelators. Triggers: val-cit, GGFG, PAB carbamate, disulfide, acylhydrazone and
the deruxtecan aminal only (no beta-glucuronide, no Val-Ala, no sulfatase triggers). Oligonucleotide conjugates and
peptide-drug conjugates with peptide payloads are not handled. There is no accuracy figure on a large data set: 12
compounds is a check that the rules do what they say, not a measured accuracy.
