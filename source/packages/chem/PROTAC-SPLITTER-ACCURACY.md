# PROTAC splitter: measured accuracy

Measured 2026-11-09 with `src/protac-accuracy.test.ts` on **PROTAC-8K**
([Zenodo 10.5281/zenodo.14715718](https://zenodo.org/records/14715718), CC BY 4.0, derived from
PROTAC-DB 3.0): 6,117 unique PROTAC SMILES. The dataset is not in this repo (PROTAC-DB's terms
forbid redistributing its raw data); the harness runs only when `PROTAC8K_DIR` points at an
extracted copy. This file holds aggregate numbers only.

## What is and is not measured

| Question | Reference | Quality of the reference |
| --- | --- | --- |
| Does the splitter name the right E3 ligase? | The database's own E3 label | Real labels, but incomplete (see dual-ligand note) |
| Are the part boundaries right? | Docked warhead / E3-ligand structures shipped with the dataset, embedded into the PROTAC by heavy-atom graph | Independent, but a **convention**, not absolute truth. The files are named `{target}_{uniprot}_{n}` and are not linked to rows by id, so we match by UniProt/E3 name and require the ligand to embed (>= 10 heavy atoms). Biased toward PROTACs that have such a structure (3,199 warheads, 5,484 E3 ligands). |
| Is the linker right? | None available | Only indirectly: linker size error = predicted minus (molecule - warhead truth - E3 truth) |

## Results

**E3 recognition (5,779 CRBN/VHL-labelled entries)**

| | Before revision | After revision |
| --- | --- | --- |
| Correct family | 95.7% (5,530) | **98.6% (5,696)** |
| Missed (no E3 found) | 220 (VHL 148, CRBN 72) | 54 (CRBN 50, VHL 4) |
| Wrong family | 29 | 29 |
| Reports CRBN/VHL on entries labelled with another E3 | 21 of 369 | 29 of 369 |

The revision was driven by the misses: CRBN pattern now allows carbon at the glutarimide
3-position (phenyl-glutarimides); VHL gained a generic 4-hydroxyproline-amide fallback (the
specific VH032 pattern missed alpha-methylbenzylamides, isoxazole and beta-amino variants).
The 21 "false positives" first measured were inspected: they are SNIPER-type molecules carrying
both an IAP ligand and a genuine VH032 VHL ligand, labelled only with the IAP. The 8 added by the
revision were **not** inspected. The remaining 50 CRBN misses were not analysed.

**Splitting** 5,587 of 6,117 split (91%); 392 no E3 found; 138 E3 plus no aromatic warhead.
Zero partition violations (parts are disjoint and cover every atom). ~10 ms per molecule.

**Boundaries vs docked-ligand reference**

| | n | Exact | Contains reference | Mean Jaccard |
| --- | --- | --- | --- | --- |
| E3 ligand | 5,484 | 3.8% | 10.5% | 0.90 (precision 0.98, recall 0.91) |
| Warhead, default (`absorbSaturatedRings` on) | 3,199 | **23.7%** | **50.9%** | **0.84** |
| Warhead, opt-out (`absorbSaturatedRings: false`) | 3,199 | 13.4% | 38.3% | 0.80 |

| Linker size error (predicted - reference) | n | Exact | Within 2 atoms | Median |
| --- | --- | --- | --- | --- |
| Default | 3,082 | **4.3%** | **29.2%** | +2 |
| Opt-out | 3,082 | 2.2% | 17.1% | +4 |

Reading the errors: the E3 ligand is off by exactly one atom in 47% of cases (the reference
includes the exit atom, we do not), i.e. a consistent convention offset, not a wrong region. Before
`absorbSaturatedRings` became the default, the warhead left a whole piperazine/piperidine ring (6
atoms) in the linker in many cases where the reference puts it in the warhead (a spike at 6 missing
atoms, 376 cases); the default removes most of those (19 cases remain). The cost is a convention
that contradicts common descriptions for some compounds (e.g. ARV-110's piperidine is usually
called linker); pass `{ absorbSaturatedRings: false }` to get the previous behaviour. A median
linker overestimate of +2 atoms and 4.3% exact agreement show the linker/warhead boundary is still
far from solved.

## Known weaknesses

- **`confidence` is not calibrated, and is slightly inverted.** Splits with confidence >= 0.8
  contain the reference warhead in 48.4% of cases, splits < 0.8 in 53.4%. The "ambiguous bare
  benzene" flag fires on 51% of splits and does not separate good from bad. Treat it as a hint to
  show alternatives, not a probability.
- Only CRBN and VHL are recognised. Other labelled E3s in the data (cIAP1/IAP/XIAP, MDM2, DCAF16,
  KEAP1 ...) are about 6% of entries and come back as no E3 (or are matched through a second ligand).
- 50 labelled-CRBN entries are still missed (cause not analysed).
- The warhead boundary is a heuristic (first aromatic ring system), not a POI-ligand library.

## Size rule: glues are not PROTACs (added after PDB 5HXB)

CC-885 (ligand 85C in PDB 5HXB, 31 heavy atoms) and CC-90009 (32) are GSPT1 molecular glues, but the splitter
cut them into E3 ligand, linker and warhead at confidence 0.9 and the viewer called 5HXB a degrader complex. A CRBN
ligand with a short aromatic tail is not enough to be a PROTAC, so a molecule below `MIN_PROTAC_HEAVY_ATOMS = 36`
heavy atoms is now reported as `e3-binder-only` ("treated as a recruiter or molecular glue"). Measured on the 6117
unique structures of PROTAC-8K: 21 (0.34%) are below 36 heavy atoms, the 1st percentile is 43, the median 66; the seven
fixture degraders have 53 to 69. The cost is at most those 21 compounds, which may themselves be mislabelled. This is
a size cut, not a chemistry test: a large glue (rapamycin-sized) would still be judged by the geometry code
(`assignGlueRoles`), and a large CRBN-ligand-plus-tail molecule that is a glue would still be split as a PROTAC.
