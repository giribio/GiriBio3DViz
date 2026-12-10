# Molecular 3D Viewer: Gap Analysis and Product Spec

Nov 6, 2026 · @CSB Connect

## Summary

No viewer on the market treats a modern drug modality as a first-class object. PyMOL, ChimeraX, VIDA, VMD, Jmol and py3Dmol all see atoms, residues and chains. To them a PROTAC is one large HETATM residue, an ADC is a protein with an unknown ligand on a cysteine, and a stapled or N-methylated peptide breaks the cartoon.

The opportunity is a web-native viewer, built on the Mol\* engine, that adds three things none of the incumbents have together:

1. **A modality layer.** Each object knows its parts: warhead, linker and E3 ligand for degraders; domains, CDRs and numbering for antibodies; conjugation site, linker, payload and drug-to-antibody ratio (DAR) for conjugates.
2. **Correct small-molecule chemistry.** Bond orders, charges, aromaticity and stereo from the source file or an RDKit pass, with a live 2D sketch linked to the 3D scene.
3. **Shareable, reproducible scenes.** Every view is a text spec (an extension of MolViewSpec) that opens in a browser, a notebook or a slide, so a biologist can open what a chemist built.

The five gaps that matter most for a mixed discovery team:

- No tool splits a degrader or conjugate into named components you can colour, select or measure.
- Ternary complexes and glue-induced interfaces have no dedicated view: no cooperativity context, no POI vs E3 interface map, no ensemble of predicted poses.
- Antibody numbering (IMGT, Kabat, Chothia, AHo) and CDR definitions sit in separate tools, never in the viewer's selection language.
- Selection languages are residue-and-chain based; only Jmol can select by chemical substructure (SMARTS).
- Sharing is a PNG or a version-locked session file; the people who need to see the structure most often can't open it.

## Landscape

Mol\* is the most actively developed engine and the only one already standard at the PDB archives; PyMOL and ChimeraX still own desktop figure-making and analysis.

| Tool | Owner, licence | Platform | Latest as of Nov 2026 | Best at | Health |
| --- | --- | --- | --- | --- | --- |
| [PyMOL](https://pymol.org) | Schrödinger; open-source core plus paid Incentive build | Desktop, Python | 3.1.8 (Mar 2026); 3.3 alphas on conda | Publication figures, scripting, movies | Active; new UI, scenes and timeline are [Incentive-only](https://pymol.org/d/media:new30) |
| [ChimeraX](https://plato.cgl.ucsf.edu/chimerax/news.html) | UCSF RBVI; free non-commercial, paid commercial | Desktop, VR | 1.12 release candidate (May 2026) | Cryo-EM maps, AlphaFold models, analysis commands | Active, large team |
| VIDA | OpenEye (Cadence); commercial | Desktop | v4.4 is the last major release on [OpenEye's news feed](https://www.eyesopen.com/news/all) | Ligand-centric med chem, chemistry-aware grids | Legacy; vendor focus moved to the [Orion web UI](https://www.eyesopen.com/orion/user-interface) |
| [VMD](https://tcbg.illinois.edu/Research/vmd/alpha/) | UIUC; free licence | Desktop | 2.0.1 alpha (Apr 2026), Linux first | MD trajectories, very large systems | 2.0 still alpha; 1.9.x UI dated |
| [Jmol / JSmol](https://en.wikipedia.org/wiki/Jmol) | Open source, LGPL | Java desktop, JavaScript web | 16.4.x (Aug 2026) | Formats, crystallography, SMILES/SMARTS, teaching | Frequent releases, small core team |
| [3Dmol.js / py3Dmol](https://piwheels.org/project/py3dmol) | Pitt (Koes lab); open source | Web, Jupyter | py3Dmol 2.5.x (2025) | Lightest-weight embedding | Active, narrow scope |
| [Mol\*](https://zenodo.org/records/6570577/latest) | PDBe, RCSB and partners; MIT | Web, Node | v5.9.0 (May 2026) | Huge assemblies, maps, [MolViewSpec](https://academic.oup.com/nar/article/53/W1/W408/8125619) scenes | Very active; default at RCSB, PDBe, AlphaFold DB |
| [NGL / nglview](https://github.com/nglviewer/nglview) | Open source, MIT | Web, Jupyter | nglview 4.0 (Oct 2025) | MD in notebooks | Maintenance mode; [RCSB dropped NGL](https://bioinformatics.rcsb.org/news/6661c72262451e4e35915f7a) in June 2024 |

Commercial suites (Schrödinger Maestro, Chemical Computing Group MOE, BIOVIA Discovery Studio, Cresset Flare, OpenEye Orion, SAMSON) carry modality tools such as PROTAC ternary-complex modelling, but their viewers are tied to their own platform and licence. That leaves the team members without a seat with nothing.

## Capability matrix

Every tool handles proteins well; every tool fails on degrader, glue, antibody and conjugate semantics. The middle rows, chemistry and interactions, are where the tools split. Ratings are my assessment of stock installs without third-party plugins: Good, Partial, Poor, None.

| Capability | PyMOL | ChimeraX | VIDA | VMD | Jmol | 3Dmol.js | Mol\* |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Protein cartoon, surface | Good | Good | Partial | Good | Good | Good | Good |
| DNA / RNA (bases, ladders, pairing) | Good | Good | Poor | Good | Good | Partial | Good |
| Cyclic, stapled, non-natural peptides | Partial | Partial | Partial | Partial | Partial | Poor | Partial |
| Small-molecule chemistry (bond orders, charge, aromaticity) | Partial | Partial | Good | Poor | Good | Partial | Partial |
| 2D sketch linked to 3D | None | None | Good | None | Partial | None | None |
| Interaction analysis (H-bond, ionic, pi, halogen) | Partial | Good | Good | Partial | Partial | None | Good |
| PROTAC components (warhead, linker, E3 ligand) | None | None | None | None | None | None | None |
| Ternary complex interface (POI vs E3) | Partial | Partial | Poor | Partial | Poor | Poor | Partial |
| Glue-induced neo-interface | None | None | None | None | None | None | None |
| Antibody numbering and CDRs | None | None | None | None | None | None | None |
| ADC / PDC conjugate (site, linker, payload, DAR) | None | None | None | None | None | None | None |
| Glycans (SNFG symbols) | Partial | Partial | None | Partial | Partial | None | Good |
| Large assemblies and density maps | Partial | Good | Poor | Good | Poor | Poor | Good |
| MD trajectories | Partial | Partial | Poor | Good | Poor | Partial | Partial |
| Predicted models (pLDDT, PAE, ensembles) | Partial | Good | None | Poor | Poor | Partial | Good |
| Runs in browser or notebook | None | Partial | None | None | Good | Good | Good |
| Reproducible text-based scene | Partial | Partial | Partial | Partial | Good | Partial | Good |
| Real-time co-viewing | None | Partial | None | None | None | None | None |

Partial for ternary complexes means you can compute buried surface or contacts between two chains by hand; nothing knows which chain is the POI or the ligase, or that the small molecule spans both. ChimeraX's Partial on co-viewing is its shared-session meeting mode, built for VR rather than a review call.

## Tool-by-tool gaps

Each tool's gaps follow from what it was built for: PyMOL for figures, ChimeraX for structural biology, VIDA for ligands, VMD for simulation, Jmol for teaching, 3Dmol.js for embedding, Mol\* for the archive.

### PyMOL

- Chemistry follows the file, not the molecule. PDB input gets guessed bond orders; ATOM vs HETATM drives behaviour, so modified residues and peptide macrocycles lose their cartoon unless you change flags by hand.
- No chemistry-pattern selection in the core language; you can't select "the amide bonds in the linker" or "the VHL hydroxyproline motif".
- Out of the box, interactions stop at polar contacts. Pi-stacking, cation-pi, halogen bonds and salt bridges need plugins or scripts.
- The modern UI, scenes panel, timeline and multi-level undo are Incentive features; the open-source build trails.
- Sessions (.pse) are binary and version-bound. Sharing in practice means exporting a PNG.
- States serve as a stand-in for ensembles; there's no PAE view or confidence-aware styling beyond B-factor colouring.

### ChimeraX

- The best analysis toolkit of the group, but small-molecule handling depends on the PDB Chemical Component Dictionary. Novel ligands from docking or design tools arrive with weak perception.
- No 2D chemical depiction, so a chemist can't read the molecule they're looking at.
- Commercial use needs a paid licence, which slows rollout in pharma.
- Desktop only; sharing means a session file the reader must open in ChimeraX.
- Presets are generic (cartoon, sticks, publication). Nothing is tuned for a degrader, a glue or an antibody.
- A dense command language suits power users and loses occasional ones.

### VIDA

- Strong ligand chemistry from OEChem, but macromolecular rendering is dated and large assemblies or density maps are out of reach.
- The vendor's visualisation investment has moved to Orion's web interface, so VIDA carries legacy risk.
- Closed and licensed, with no biologics awareness.

### VMD

- Built for MD. No reliable bond orders or aromaticity, so ligand chemistry reads poorly.
- VMD 2.0 is still alpha and Linux-first; the stable 1.9.x interface feels its age, and scripting is mostly Tcl.
- No web or notebook story beyond third-party wrappers.

### Jmol / JSmol

- The only tool here with SMILES and SMARTS search in its selection language, plus the widest format support.
- Rendering looks dated next to Mol\* or ChimeraX, and JavaScript performance falls off on large complexes.
- The scripting language is powerful but idiosyncratic, and a small core team carries it.

### 3Dmol.js / py3Dmol

- The easiest way to put a molecule in a notebook or web page.
- py3Dmol is one-way: the notebook can't receive picks, selections or measurements back.
- Selections are JSON objects, not a language. No interaction analysis, no 2D, no maps worth using, basic rendering.

### Mol\*

- The best web engine: huge structures, maps, trajectories, SNFG glycans, an interactions extension, and MolViewSpec for text-based scenes.
- Its own authors describe a [steep learning curve](https://academic.oup.com/nar/article/53/W1/W408/8125619); building a plugin needs TypeScript fluency.
- Small-molecule editing and 2D depiction are still basic; there's no linked sketcher.
- No modality semantics, no antibody numbering, no conjugate model. Everything in this spec's modality layer is missing, but the engine can host it.

### NGL / nglview

- Still handy for MD in Jupyter, but RCSB retired it in favour of Mol\*. Treat it as a migration target, not a foundation.

## Modality deep dives

Each modality needs the viewer to know what its parts mean, not just where its atoms are. The right-hand column is the requirement the spec takes forward.

| Modality | What the scientist needs to see | What tools miss today | What the new viewer does |
| --- | --- | --- | --- |
| Proteins | Fold, pockets, flexibility, conservation, mutations | Pockets and conservation come from separate tools; confidence (pLDDT, PAE) rarely shown next to a ligand | Pocket and conservation tracks on the sequence bar; confidence-aware styling by default for predicted models |
| DNA / RNA | Base pairing, grooves, tertiary motifs, modified nucleotides | Modified nucleotides (2'-OMe, 2'-F, LNA, phosphorothioate) break backbone rendering; no pairing annotation | Base-pair and stacking annotation (DSSR-style); modified nucleotides kept in the backbone with a badge |
| Peptides (linear, cyclic, stapled, non-natural) | Backbone shape including macrocycle closure, staples, N-methyls, D-amino acids | Cartoon breaks at non-standard residues; cyclic closure not drawn; the peptide is often typed as a ligand | Polymer perception by backbone pattern, not residue name; HELM import; staple and cyclisation shown as named links |
| Small molecules | Correct chemistry, 2D and 3D side by side, strain, interactions, SAR series | Bond orders guessed from PDB; no 2D; no series overlay with properties | RDKit-backed perception; linked 2D sketch; series overlay with property colouring; torsion strain flags |
| PROTACs | Warhead, linker, E3 ligand as parts; linker conformation; exit vectors | Whole molecule is one residue; parts can't be coloured or measured | Auto-split into components (SMARTS library plus a learned splitter); exit-vector arrows; linker length and solvent exposure readout |
| Molecular glues | New interface the glue creates; degron and surface hotspots | Nothing separates glue-mediated contacts from native ones | Neo-interface view: contacts that exist only in the glue-bound state, shown against the apo or binary structure |
| Ternary complexes | POI vs E3 interface, PROTAC spanning both, cooperativity context, ensemble of poses | Two chains and a ligand with no roles; a single static pose | Roles (POI, E3, degrader) as first-class; interface map; ensemble browser for modelled poses with scores; lysine-to-E2 reach |
| Antibodies (IgG, Fab, scFv, VHH, bispecific) | Domains, CDRs by scheme, paratope vs epitope, developability patches | Numbering lives in ANARCI or AbNumber, outside the viewer | Numbering on load (IMGT default; Kabat, Chothia, AHo switchable); CDRs as selectable sets; hydrophobic and charge patch overlay |
| ADCs | Conjugation sites, linker, payload, DAR distribution, site accessibility | Payload invisible or a floating ligand; no notion of DAR | Conjugate model: site, linker, payload as parts; DAR as a set of instances; site solvent exposure |
| PDCs | Peptide carrier, cleavable linker, payload, receptor engagement | Same as ADC, plus peptide rendering issues above | Same conjugate model on a peptide carrier |
| Covalent inhibitors | Warhead, covalent bond, nucleophile | The covalent link often dropped or drawn as a clash | Covalent bond kept and labelled; warhead class shown |
| Oligonucleotide conjugates (siRNA-GalNAc, ASO) | Strand chemistry, conjugate ligand, receptor | Modified backbone and conjugate both break rendering | Nucleic-acid polymer with modifications plus a conjugate part |
| Radioconjugates and degrader-antibody conjugates | Chelator and metal; degrader as payload | No representation for the chelate or for a degrader as payload | The conjugate model reused; chelate shown as a metal-coordination part |

## Selection language

Every incumbent selects by chain, residue number, residue name and atom name. Only Jmol selects by chemistry, and none selects by meaning ("the linker", "CDR-H3", "the POI side of the interface"). The new viewer keeps the familiar dialects and adds a semantic layer on top.

| Task | PyMOL | ChimeraX | VMD | Jmol | 3Dmol.js |
| --- | --- | --- | --- | --- | --- |
| Chain A, residues 10 to 20 | `chain A and resi 10-20` | `/A:10-20` | `chain A and resid 10 to 20` | `10-20:A` | `{chain:'A', resi:['10-20']}` |
| Protein residues within 5 Å of ligand LIG | `byres (polymer within 5 of resn LIG)` | `:LIG :<5 & protein` | `same residue as (protein and within 5 of resname LIG)` | `within(5.0, [LIG]) and protein` | `{within:{distance:5, sel:{resn:'LIG'}}, byres:true}` |
| Atoms matching a substructure | Not in core | Not in core | Not available | `search("<SMARTS>")` | Not available |
| "The linker of the PROTAC" | Not possible | Not possible | Not possible | Only by a hand-written SMARTS | Not possible |

Mol\* already parses PyMOL, VMD and Jmol dialects through its script selector, and MolViewSpec selects by mmCIF label fields. That gives the new viewer a ready base.

### Proposed model

Selections resolve through four levels: **entity → modality part → residue or fragment → atom**. Any classic dialect still works; the semantic terms sit on top and compile down to atom sets.

```text
protac:warhead                          # parts from the component splitter
protac:linker and solvent_exposed
ternary:interface(POI, E3)              # roles, not chain letters
glue:neo_interface                      # contacts absent in the binary state
ab(H):CDR3[IMGT]                        # numbering scheme as a qualifier
ab:paratope within 4 of antigen
adc:payload  |  adc:site(*)  |  adc:dar=4
smarts("[CX3](=O)[NX3]") and protac:linker
pyMOL{ byres (polymer within 5 of resn LIG) }   # any legacy dialect, wrapped
```

Three rules keep it usable by the whole team:

1. Every selection has a plain-English label shown in the UI and saved in the scene, so a biologist reads "CDR-H3 (IMGT)", not `ab(H):CDR3[IMGT]`.
2. Every click, lasso or sequence-bar drag writes the equivalent expression into the history, so point-and-click users learn the language.
3. Selections serialise into the scene spec, so a shared view re-selects the same atoms when the structure is re-numbered or re-predicted.

## Product spec

The product is a browser-first viewer on the Mol\* engine with a modality layer, RDKit chemistry and shareable scenes; it complements PyMOL and ChimeraX rather than replacing them for expert figure work.

### Who it serves

| Persona | Job to be done | Today's workaround |
| --- | --- | --- |
| Medicinal chemist | Read the binding mode of a series and plan the next compound | PyMOL or Maestro plus a separate 2D tool |
| Degrader scientist | Compare ternary poses, pick linker exit vectors and lengths | Hand-coloured PyMOL sessions, spreadsheets of poses |
| Biologics engineer | See CDRs, paratope, epitope and liability patches on an antibody or conjugate | ANARCI output pasted into PyMOL selections |
| Structural or computational scientist | Check models, maps, ensembles and confidence; script batches | ChimeraX, Python notebooks with py3Dmol |
| Biologist, project lead | Open what a colleague shared and understand it in a minute | Slides with static PNGs |

### Design principles

1. **Meaning before atoms.** Load a file and the viewer says what it is: "VHL-based PROTAC bridging BRD4 BD2 and VHL", not "3 chains, 1 ligand".
2. **Correct chemistry or a visible warning.** Never silently guess bond orders; flag what was inferred.
3. **One link opens it.** Every view is a URL backed by a text scene spec; no install for readers.
4. **Progressive depth.** Presets and plain-English selections for occasional users; full command language and Python for experts.
5. **Two-way scripting.** Notebook users get picks, selections and measurements back in Python, unlike py3Dmol.

### Feature set

| Feature | Priority | Gap it closes |
| --- | --- | --- |
| Modality auto-detection on load (protein, nucleic acid, peptide, small molecule, degrader, glue complex, antibody, conjugate) | P0 | Tools see only atoms and residues |
| RDKit perception for ligands, with 2D sketch linked to 3D (hover and select both ways) | P0 | Guessed bond orders; no 2D outside VIDA |
| PROTAC component splitter with named parts, exit vectors and linker readouts | P0 | Degrader is one residue everywhere |
| Ternary complex roles, interface map and pose-ensemble browser | P0 | Single static pose; no POI or E3 roles |
| Antibody numbering on load (IMGT default, Kabat, Chothia, AHo) with CDR sets | P0 | Numbering outside the viewer |
| Semantic selection language plus PyMOL, ChimeraX and VMD dialects | P0 | Residue-only selections |
| Scene spec (MolViewSpec superset) with shareable link and embed | P0 | PNGs and version-bound sessions |
| Glue neo-interface view against apo or binary structure | P1 | No tool isolates glue-created contacts |
| Conjugate model for ADC, PDC, oligo and radioconjugates (site, linker, payload, DAR) | P1 | Payload invisible or floating |
| Interaction fingerprints across a series, with SAR table linked to the scene | P1 | One structure at a time |
| Two-way Jupyter widget and Python API | P1 | py3Dmol is one-way |
| Peptide perception by backbone pattern; HELM import; staple and macrocycle links | P1 | Cartoon breaks on non-natural residues |
| Confidence-aware styling (pLDDT, PAE, ensemble spread) for predicted models | P1 | Inconsistent outside ChimeraX and Mol\* |
| Real-time co-viewing with comments pinned to atoms | P2 | No review-call workflow |
| Developability overlays for biologics (hydrophobic, charge patches, liabilities) | P2 | Separate tools |
| Natural-language command bar ("show the linker and its contacts within 4 Å") | P2 | Steep learning curves |
| Export to PyMOL and ChimeraX sessions plus ray-traced stills | P2 | Lock-in either way |

### Architecture

- **Rendering:** Mol\* plugin (MIT), which brings large-structure performance, maps, trajectories, SNFG glycans and MolViewSpec.
- **Chemistry:** RDKit compiled to WebAssembly in the browser for perception, SMARTS, 2D depiction and descriptors.
- **Biologics:** numbering service (ANARCI or AbNumber) behind a small API; results cached in the scene.
- **Modality layer:** a rules-plus-model classifier that tags parts and roles, stored as annotations on the structure.
- **Scene spec:** MolViewSpec extended with modality parts, semantic selections and comments; versioned, diffable JSON.
- **Python:** an anywidget-based Jupyter widget sharing the same spec, with events flowing back to the kernel.
- **Collaboration:** shared scene state over a CRDT for co-viewing; access tied to the company's identity provider.
- **Deployment:** static web app plus optional on-premise services, so proprietary structures never leave the network.

## Roadmap, risks and open questions

Ship in three phases, each gated on a team using it for real decisions: degraders and small molecules first, because that's where today's tools fail hardest and the users are most concentrated.

&#91;embedded content: roadmap · 3 phases, 3 gates\]

Each phase opens only when the previous team is running real reviews in the viewer; phase 1 carries the P0 features from the spec.

### Risks

| Risk | Why it matters | Mitigation |
| --- | --- | --- |
| Component splitting is wrong on novel degraders | A mislabelled linker misleads design | Show confidence; one-click manual correction; corrections saved and used to retrain |
| Experts stay in PyMOL and ChimeraX | The tool becomes "for biologists only" | Import and export their sessions; dialect selections; ray-traced stills that match their figures |
| Mol\* API changes across major versions | Plugin breakage and upgrade cost | Pin versions; keep the modality layer behind a thin adapter; contribute upstream |
| Proprietary structures leave the network | Blocks pharma adoption | On-premise deployment; no third-party calls for numbering or chemistry |
| Scope creep into modelling (docking, ternary prediction) | Slows the viewer, competes with vendors | Import results from P4ward, Maestro, MOE, AlphaFold 3 and Boltz; don't compute them |

### Open questions

- [ ] Which numbering scheme is the team default for antibodies: IMGT, or AHo for developability work?
- [ ] Should glue neo-interfaces be computed against an experimental apo structure, a predicted one, or both?
- [ ] Does the team need an ELN or registration-system link (compound IDs resolved in the viewer) in phase 1?
- [ ] Build in-house, or fund extensions to Mol\* and MolViewSpec upstream and stay a thin layer?

### Sources

- [PyMOL 3.0 release notes](https://pymol.org/d/media:new30) and [PyMOL download page](https://pymol.com/)
- [UCSF ChimeraX news](https://plato.cgl.ucsf.edu/chimerax/news.html)
- [VMD 2.0 test releases](https://tcbg.illinois.edu/Research/vmd/alpha/) and [VMD 2.0 download notes](https://www.ks.uiuc.edu/Research/vmd/vmd2intro/download.html)
- [OpenEye news archive](https://www.eyesopen.com/news/all) and [Orion user interface](https://www.eyesopen.com/orion/user-interface)
- [Jmol overview](https://en.wikipedia.org/wiki/Jmol)
- [py3Dmol releases](https://piwheels.org/project/py3dmol) and [py3Dmol project page](https://pypi.org/project/py3Dmol/2.4.0)
- [Mol\* v5.9.0 release](https://zenodo.org/records/6570577/latest) and [MolViewSpec paper, NAR 2025](https://academic.oup.com/nar/article/53/W1/W408/8125619)
- [nglview repository](https://github.com/nglviewer/nglview) and [RCSB NGL deprecation notice](https://bioinformatics.rcsb.org/news/6661c72262451e4e35915f7a)
- [P4ward ternary complex modelling preprint](https://www.biorxiv.org/content/10.1101/2024.11.28.625921.full.pdf) and [PROTAC-DB help](https://cadd.zju.edu.cn/protacdb/help)
