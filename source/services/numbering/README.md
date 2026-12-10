# GiriBio3DViz antibody numbering service

Numbers antibody variable domains (IMGT, Kabat, Chothia) and reports CDR/framework regions. The viewer calls it
over HTTP; sequences are held in memory only (nothing is logged or written to disk), so it can run on-premise next
to the viewer and proprietary sequences never leave the network.

## Engine and licences (read this before deploying)

| Component | Role | Licence |
| --- | --- | --- |
| [RDKit](https://www.rdkit.org) | SMILES to 3D conformers (`/v1/embed3d`); the browser build has no 3D embedding | BSD-3-Clause |
| [PoseBusters](https://github.com/maabuu/posebusters) 0.6.5 | pose validity checks (`/v1/posebusters`): bond lengths and angles, ring flatness, clashes, volume overlap; optional | BSD-3-Clause |
| [ANARCI](https://github.com/oxpig/ANARCI) | numbering schemes, HMM database | BSD-3-Clause (checked in the installed package) |
| [pyhmmer](https://github.com/althonos/pyhmmer) (HMMER 3) | runs the HMM search | MIT / BSD-3 |
| CDR boundary tables | copied from AbNumber 0.4.4 `common.py` | MIT |
| FastAPI, uvicorn | HTTP | MIT / BSD |

ANARCI normally shells out to the `hmmscan` executable, which has no native Windows build. `hmmer_shim.py` replaces only
that one function with pyhmmer and rebuilds the two per-column annotation strings ANARCI parses, so everything
downstream is ANARCI's own code.

**Not used on purpose:** AntPACK (Academic Software Licence, non-commercial, and it needs a vendor licence key) and
ANARCII. Neither fits a product used by industry teams. If you want a different engine, replace `engine.py`; the HTTP
contract is all the viewer depends on.

## Run

```bash
cd services/numbering
uv venv .venv --python 3.12
uv pip install --python .venv/Scripts/python.exe anarci pyhmmer rdkit playwright fastapi uvicorn pytest posebusters   # Linux/macOS: .venv/bin/python
.venv/Scripts/python.exe -m uvicorn vizu_numbering.app:app --host 127.0.0.1 --port 8765
.venv/Scripts/python.exe -m pytest tests
```

Set `VIZU_NUMBERING_CORS` (comma separated origins) when the viewer is served from somewhere other than
`localhost:5173/4173`. In the viewer, point at the service with `?numbering=http://127.0.0.1:8765`.

## API

`GET /v1/health` returns the engine name and version, and `features` (`numbering`, `embed3d`, `render`, `posebusters`).

`POST /v1/posebusters` takes `{protein_pdb, ligand_molblock}` (the pocket as PDB text; the ligand as a V2000 molfile with 3D coordinates and bond orders) and returns `{version, passed, total, all_passed, checks: [{id, label, ok}], metrics}`. 503 when PoseBusters is not installed, 422 when an input cannot be read. Held in memory only. It checks that a pose is plausible; it does not name interactions.

`POST /v1/number` with `{"sequences": [{"id": "H", "sequence": "EVQL..."}], "scheme": "imgt"}` returns, per sequence, a
list of `domains` (an scFv has two; a non-antibody has none). Each domain has `chain_type` (H, K or L), `species` (the
best-matching *model*, human or mouse unless neither fits, not necessarily the true origin), `seq_start`/`seq_end`
(0-based, inclusive), `residues` (`i` sequence index, `p` position label such as `111A`, `a` residue, `r` region) and
`regions` (`FR1 CDR1 FR2 CDR2 FR3 CDR3 FR4`, each with `start`, `end`, `sequence`).

## Verified

`tests/test_engine.py` checks trastuzumab, bevacizumab and rituximab Fabs (PDB 1N8Z, 1BJ1, 2OSL) against their published
IMGT and Kabat CDRs, trastuzumab against Chothia, an scFv (two domains), species reporting, a non-antibody (ubiquitin)
and input validation. Not verified: nanobodies/VHH, T-cell receptors (excluded), unusual insertions, AHo and Martin
(not offered).

## Known behaviour

ANARCI prefers human and mouse models because a model of another species can shift numbering (a rhesus kappa model moved
Cys23 of a humanised light chain to 24 in testing). It falls back to any species when neither scores high enough.
