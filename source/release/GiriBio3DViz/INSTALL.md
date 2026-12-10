# Installing GiriBio3DViz

GiriBio3DViz runs on Windows, macOS and Linux. You need:

| | |
|---|---|
| **Python** | 3.12 recommended (3.10 to 3.13 should work; 3.12 is what this release was tested with) |
| **A browser** | a current Chrome, Edge, Firefox or Safari with WebGL2 (any computer from the last ~8 years) |
| **Internet** | for the first installation (Python packages, ~300 MB) and to open structures from the PDB and AlphaFold databases |
| **Disk** | about 1 GB with the Python environment |

You do **not** need Node.js, a compiler or administrator rights. Everything installs inside this folder (`.venv`) or in a conda
environment, and can be removed by deleting it.

## Option A: one click (recommended)

1. **Install Python 3.12** from https://www.python.org/downloads/ if you do not have it.
   On Windows, tick **"Add python.exe to PATH"** in the installer.
2. **Start GiriBio3DViz:**
   - **Windows:** double-click `run-windows.bat`.
   - **macOS:** double-click `run-macos.command`. The first time, macOS may refuse it because it was downloaded: right-click it,
     choose **Open**, then **Open** again. If it does not start, in Terminal run `chmod +x run-macos.command run-unix.sh` once.
   - **Linux:** in a terminal, in this folder: `sh run-unix.sh`
3. The first start creates a private Python environment in `.venv` and installs the packages (a few minutes). Your browser then
   opens at **http://127.0.0.1:8765/**. Later starts take a few seconds.
4. To stop it, close the terminal window or press **Ctrl+C** in it.

## Option B: conda or mamba

```bash
conda env create -f environment.yml
conda activate giribio3dviz
python -m giribio3dviz              # run from this folder
```

## Option C: pip in a virtual environment

```bash
python -m venv .venv
# Windows:  .venv\Scripts\activate          macOS/Linux:  source .venv/bin/activate
pip install -r requirements.txt               # or, for the exact tested versions: pip install -r requirements-lock.txt
python -m giribio3dviz                        # run from this folder
```

**Or install it as a command** (works from any folder afterwards): `pip install .` then `giribio3dviz`.
With [uv](https://docs.astral.sh/uv/): `uv venv && uv pip install -r requirements.txt && uv run python -m giribio3dviz`.

## Check the installation

```bash
python -m giribio3dviz --check      # checks the viewer files, RDKit, ANARCI (against published CDRs) and PoseBusters
pip install pytest && python -m pytest tests     # the full tests (about 10 s)
```

`--check` should end with **"Everything works."**

## Options

```bash
python -m giribio3dviz --port 9000          # another port (default 8765)
python -m giribio3dviz --no-browser         # do not open a browser
python -m giribio3dviz --host 0.0.0.0       # reachable from other computers on your network (for a teaching lab)
```

`--host 0.0.0.0` lets anyone who can reach your computer use the service; use it only on a network you trust.

### Optional: a picture when a computer cannot draw 3D

On a computer without WebGL2 the viewer can show one picture rendered by the service. This needs Playwright and a browser:

```bash
pip install playwright && python -m playwright install chromium
# then start with:  VIZU_BROWSER_CHANNEL=chromium python -m giribio3dviz     (Windows PowerShell: $env:VIZU_BROWSER_CHANNEL="chromium")
```

## Updating and removing

- **Update:** replace this folder with the new release (keep or delete `.venv`; deleting it makes the next start reinstall).
- **Remove:** delete this folder (and `conda env remove -n giribio3dviz` if you used conda). Settings such as saved views live in
  your browser's storage for http://127.0.0.1:8765; clear the site's data in the browser to remove them.

## Troubleshooting

| Problem | What to do |
|---|---|
| "Python was not found" | Install Python 3.12 from python.org (Windows: tick "Add python.exe to PATH"), then start again. |
| "Port 8765 is in use" | GiriBio3DViz is probably already running: open http://127.0.0.1:8765/. Or start with `--port 9000`. |
| Installing packages fails | Check the internet connection (behind a proxy: `pip install --proxy http://proxy:port -r requirements.txt`). Delete `.venv` and start again. Use Python 3.12 if another version fails. |
| The browser does not open | Open http://127.0.0.1:8765/ yourself. |
| "3D rendering is unavailable" | The browser has no WebGL2: update the browser or graphics driver, or try another browser. |
| A structure does not open | Opening by ID needs internet (RCSB PDB / AlphaFold). Check the ID; or paste a SMILES / open a script instead. |
| Antibody numbering, SMILES to 3D or the pose check say the service is not running | The page was not started by GiriBio3DViz's launcher, or the launcher stopped. Start it again; the start screen's "Check again" re-checks. |
| `--check` shows FAIL | Read the message; reinstall with `pip install -r requirements-lock.txt` (the exact tested versions). |

## Build from source (developers)

The complete source is in `source/` (TypeScript monorepo for the viewer; Python for the service).

```bash
cd source
npm ci                          # Node.js 20 or newer (tested with Node.js 26)
npm run dev                     # the viewer at http://localhost:5173 (start the service separately, see below)
npx tsc -b && npx vitest run    # type check and unit tests
npx playwright test             # browser tests (Edge); see source/README.md
node scripts/build-release.mjs  # rebuild a release folder like this one (in source/release/GiriBio3DViz)
npm run desktop                 # the desktop app (Electron; downloads Electron on first npm ci)
```

The service from source: `cd source/services/numbering`, create a Python environment, `pip install -r ../../../requirements.txt`
(or the same packages), then `python -m uvicorn vizu_numbering.app:app --port 8765`. With the development viewer on port 5173 it
accepts browser calls from `localhost:5173` by default (`VIZU_NUMBERING_CORS` changes that).

Internal names in the source still say `vizu` (packages `@vizu/*`, the Python packages `vizu` and `vizu_numbering`, browser
storage keys `vizu.*`, the `vizu-scene` link format); they are kept so saved settings and existing share links keep working.
