# Changelog

## 1.0.1 (2026-12-10)

- Fix: the local service now lives inside the launcher package (`giribio3dviz/vizu_numbering`). In 1.0.0 it was a separate
  top-level folder, and a copy of the release without that folder stopped at start with `No module named 'vizu_numbering'`.
  A copy that lacks the service now says so in plain words.
- `pip install .` installs the service as part of the `giribio3dviz` package.

## 1.0.0 (2026-12-10)

First public release.

- Viewer on Mol* 5.9.0: PDB entries, AlphaFold models, SMILES / mol blocks, peptides (sequence, HELM), PyMOL and ChimeraX scripts.
- Degraders and glues: PROTAC parts, ternary-complex roles, protein–protein interface; molecular-glue detection.
- Ligand interactions: classical and non-classical, 3D lines and labels, per-residue list, 2D interaction map with 300 dpi PNG and SVG export.
- PoseBusters pose checks; antibody numbering (ANARCI: IMGT, Kabat, Chothia, Martin, AHo), CDRs, paratope, liabilities.
- Selection language (with PyMOL / ChimeraX syntax), share links, PyMOL / ChimeraX export, Python scene API.
- Views (undo/redo, saved views), figures up to 4×, display quality levels, hand gestures, command palette, collapsible sidebar.
- One-command launcher serving the viewer and the service on one address; conda, pip and uv installation.

**Tested for this release:** Windows 11, Microsoft Edge (hardware GPU and software rendering), Python 3.12 — unit tests (TypeScript,
Python), browser tests (Playwright) and the release's own tests. **Not tested:** macOS, Linux, Firefox, Safari, and Python other
than 3.12; the launchers for macOS and Linux were written for them but not run on them.
