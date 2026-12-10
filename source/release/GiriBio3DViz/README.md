# GiriBio3DViz

**A free, open-source 3D molecular viewer for the research and learning community**, built for the molecules of modern drug
discovery: PROTAC degraders and ternary complexes, molecular glues, antibodies and nanobodies, peptides and antibody–drug
conjugates. It runs in your web browser, on your own computer, with a small local service for chemistry, antibody numbering and
pose checks.

Developed with domain expertise from **Girinath G Pillai** ([GitHub](https://github.com/giribio) ·
[LinkedIn](https://www.linkedin.com/in/giribio)) and with assistance from AI (Claude, by Anthropic).
MIT licence. Version 1.0.1.

> **Install:** see [INSTALL.md](INSTALL.md). In short: install Python 3.12, then double-click `run-windows.bat`
> (Windows) or `run-macos.command` (macOS), or run `sh run-unix.sh` (Linux). The first start sets everything up; your browser
> then opens at http://127.0.0.1:8765/.

## What it does

| | |
|---|---|
| **Open** | any PDB entry by ID (e.g. 5T35), an AlphaFold model by UniProt ID (e.g. P04637), a SMILES or mol/SDF block, a peptide sequence or HELM, a PyMOL or ChimeraX script |
| **Degraders and glues** | finds the E3-ligase ligand, linker and warhead of a PROTAC; names the target and the ligase in a ternary complex; shows the protein–protein interface; recognises molecular glues |
| **Ligand interactions** | classical (hydrogen bonds, salt bridges, metal coordination) and non-classical (hydrophobic, π–π stacking, cation–π, halogen bonds) contacts, drawn in 3D as labelled dashed lines and listed per residue |
| **Pose check** | 12 PoseBusters checks of the ligand pose (bond lengths and angles, ring flatness, clashes, volume overlap) |
| **2D interaction map** | the ligand flat with the interacting residues around it; saves a 300 dpi PNG or an SVG for papers and slides |
| **Antibodies** | IMGT, Kabat, Chothia, Martin and AHo numbering (ANARCI), CDRs, paratope and epitope, sequence liabilities |
| **Chemistry** | 2D drawings, properties, substructure (SMARTS) selection, a table to compare compounds (SAR), 3D conformers from SMILES |
| **Selections** | one selection language that also reads PyMOL and ChimeraX syntax, plus terms such as `ternary:interface`, `ab(H):cdr3`, `protac:linker` |
| **Views and figures** | undo/redo of camera moves, named saved views, large pictures (up to 4×, transparent or white), Auto/Low/Medium/High display quality |
| **Share** | a link that reopens the same structure, selections, styles and camera; export to PyMOL (.pml) and ChimeraX (.cxc) |
| **Hand gestures** | rotate, move and zoom with your hands through the webcam (on your computer only; the picture is never sent anywhere) |

Press **Ctrl K** in the app to find any feature by name. **Help ▸ About and credits** lists everything it is built on.

## What runs where

- The **viewer** runs entirely in your browser. Structures are fetched from the RCSB PDB and the AlphaFold database when you open
  them, so opening a structure by ID needs internet. Nothing you type or open is uploaded anywhere else.
- The **local service** (Python) runs on your computer and answers only to it (127.0.0.1). It does antibody numbering, SMILES to
  3D and PoseBusters checks. The viewer works without it; each feature that needs it says so.
- One command starts both on one address, http://127.0.0.1:8765/.

## Folder contents

| Path | What |
|---|---|
| `run-windows.bat`, `run-macos.command`, `run-unix.sh` | start GiriBio3DViz (the first run installs what it needs) |
| `giribio3dviz/` | the launcher and the built viewer (`giribio3dviz/web`) |
| `giribio3dviz/vizu_numbering/` | the local service |
| `requirements.txt`, `environment.yml`, `pyproject.toml` | dependencies for pip, conda, or `pip install .` |
| `requirements-lock.txt` | the exact versions this release was tested with |
| `tests/` | tests of the release, the service and the published antibody CDRs |
| `source/` | the complete source code (TypeScript and Python), to rebuild or change it: see INSTALL.md, "Build from source" |
| `LICENSE`, `THIRD_PARTY_NOTICES.md`, `licenses/` | licences: this project (MIT) and every library it ships or uses |
| `CITATION.cff`, `CHANGELOG.md`, `BUILD_INFO.json` | how to cite it; what changed; when this release was built |

## Citing

If GiriBio3DViz helps your research or teaching, please cite it (see `CITATION.cff`) and the tools it rests on, listed in
`THIRD_PARTY_NOTICES.md`, section 6.

## Acknowledgements

GiriBio3DViz stands on the shoulders of open science: the **Mol\*** viewer (rendering), **RDKit** (chemistry), **PoseBusters**
(pose checks), **ANARCI** and **pyhmmer** (antibody numbering), **MediaPipe** (hand tracking), **FastAPI** and **Uvicorn** (the
service), **React**, **RxJS** and the unified/remark family (used by Mol\*), and data from the **RCSB Protein Data Bank**, the
**AlphaFold Protein Structure Database** and **ChEMBL**. The full list, with versions, licences and citations, is in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Thank you to all their authors and maintainers.

## Limits, honestly

- Interactions are read from one pose with geometric rules and without hydrogens: a "hydrogen bond" is a donor–acceptor pair at the
  right distance; the angle is not checked; water bridges are not looked for. Use it to explore and teach, and confirm key
  interactions with a dedicated tool.
- PoseBusters checks that a pose is physically plausible; a failed check is a flag to look closer, not proof of error.
- Hand-gesture thresholds were tuned on synthetic data; they may need "Fit to my hand".
- Tested on Windows 11 with Microsoft Edge and Python 3.12. Other systems and browsers should work but were not tested for this
  release (see CHANGELOG.md).

## Contributing

Issues and improvements are welcome. Build and test instructions for developers are in INSTALL.md, "Build from source".
