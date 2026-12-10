# GiriBio3DViz: 3D molecular viewer (web + desktop)

A browser-first viewer on the Mol* engine, with a layer for modern modalities (PROTACs and ternary complexes,
antibodies, nanobodies, T-cell receptors), RDKit chemistry, a semantic selection language and shareable scene links.
Product background: `Molecular 3D Viewer Gap Analysis and Product Spec.md`.

## Release for others

`release/GiriBio3DViz/` is the installable, open-source (MIT) release: a one-command launcher that serves the built viewer and the
local service on one address, `requirements.txt` / `environment.yml` / `pyproject.toml`, README, INSTALL, third-party notices and
licences, and a copy of the source. Rebuild it with `node scripts/build-release.mjs` (`--no-build` reuses the last viewer build).

## Run it

```bash
npm install
npm run dev            # http://localhost:5173
npm run build          # static site in apps/web/dist
npm run desktop        # Electron shell
```

Optional local service (antibody numbering, SMILES to 3D, server-side still pictures). The viewer works without it;
each feature that needs it says so. The start screen checks for it again after 2, 4, 8 and 16 s while it does not answer (a service that is
still starting), and when you come back to the tab; **Check again** checks at once.

```bash
cd services/numbering          # see its README for the one-time install
.venv/Scripts/python.exe -m uvicorn vizu_numbering.app:app --host 127.0.0.1 --port 8765
```

## Opening things by link

| Link | Opens |
|---|---|
| `/?pdb=5T35` or `/#pdb=5T35` | a PDB entry by ID (ligands, ternary roles, antibody numbering) |
| `/#scene=<token>` | a shared view: structure, chosen ligand, selections, styles, model, camera. The token lives after `#`, so it is never sent to a server. Made by **Copy link to this view**. |
| `/#smiles=<SMILES>` | the Molecule section with that SMILES |
| `?embed=1` (add to any link) | the 3D view alone, for iframes and slides |
| `?numbering=URL` or `?numbering=off` | the local service address (default `http://127.0.0.1:8765`) or switch it off |
| `?tier=T0..T3`, `?gov=0` | force a render tier / switch the frame governor off (testing) |

Embedding:

```html
<iframe src="https://your-host/vizu/?embed=1#scene=TOKEN" width="800" height="500" loading="lazy" allowfullscreen></iframe>
```

## From Python and notebooks

```bash
pip install -e "python[notebook]"      # the `vizu` package (scene links need no dependencies)
```

```python
from vizu import Scene, Viewer

# 1. a share link, built in code (selections are stored as expressions, never atom numbers)
link = (Scene.pdb("5T35").show("ternary:interface", color="#d55e00", label="Target-ligase interface")
        .link("https://your-host/vizu/"))

# 2. the viewer in a notebook cell, driven from Python
v = Viewer()                  # viewer served at VIZU_VIEWER_URL (default http://localhost:4173/)
v.load("5T35"); v.select("ternary:interface"); v.style("ab(H):cdr3", color="#0072b2")
v.state, v.selection          # synced widget state: ligands, ternary/glue status, selected residues
```

Commands are fire-and-forget and answers arrive as widget state, so reads never block a running cell. The widget uses the
viewer's scripting bridge: the viewer must be opened with `?bridge=<the embedding page's origin>`; it then answers only
messages from that origin and from its parent window, and replies only to that origin. Without `?bridge=` it answers nobody.
Commands: `ping state load scene.apply scene.get select style style.clear ligand screenshot` (see `apps/web/src/bridge.ts`).

## Views: undo, redo and saved views

**Views ▾** (top right) opens a menu with Saved views and undo, Figure, Hand gestures and the Display quality selector; **Saved views and undo** opens a small card. Each time the camera comes to rest (after the mouse, your hands or a stored view), that
is one step: **Undo** and **Redo** (Ctrl+Z, Ctrl+Shift+Z or Ctrl+Y, except while typing in a field) fly the camera back and forth,
so a bad hand movement is never lost. **Save** keeps the camera under a name (for example "linker close-up"); clicking the name
flies there. Saved views are kept in this browser (`localStorage` key `vizu.views`) per structure (entry id and atom count), so a
view made on one structure is never offered on another, and the history starts again when a different structure is opened. Ctrl+K
has "Undo the last view change", "Redo the view change", "Save this view with a name" and "Go to saved view: …", which also work
as typed or spoken commands in the hand-gesture card. Not part of share links yet; the camera in a link is unchanged.

## Figure: large pictures for papers and slides

**Figure** (Views ▾ menu, or Ctrl+K and type "figure") saves what is in the 3D view as a PNG at 1 to 4 times its on-screen size, with
the background as on screen, **transparent** or **white**, and a quality of Standard, High (soft shadows) or Best (a few seconds).
The picture keeps the shape of the view; the size is reduced, and the message says so, if the graphics card cannot make it that
large. The file name carries the size (for example `5T35-figure-2400x1400.png`). The screen is not resized and the scene colour is
put back afterwards. Choices are remembered in this browser (`vizu.figure`). Set the camera (or go to a saved view) and styles first.
Not checked: how the pictures look at 4x on a weak graphics card, or print resolution (the PNG carries no dpi).

## Moving the molecule with your hands

Open **Hand gestures** (Views ▾ menu, or Ctrl+K and type "hands", or `?gestures=1`) and press **Start camera**. The browser asks
for the camera; nothing starts without that click.

| Gesture | Effect |
|---|---|
| Pinch thumb and index, move the hand | rotate (a fast release keeps it spinning) |
| Fist, move the hand | move the molecule |
| Pinch with both hands, spread or close them | zoom |
| Pinch with both hands, twist | roll |
| Point with the index finger | highlights the atom or residue under the fingertip |
| Point, then a quick pinch | selects it (a pinch only counts as a pick just after pointing) |
| Peace sign held about a second | reset the view |
| Open hand held still for 1.5 s | lock tracking (a wave at a colleague then does nothing); the same hold unlocks |
| Open hand | let go, nothing moves |

**The card** sits at the bottom left, above the status line, and is compact: the camera window with its status line on it, and
(on a first run) one guide step. **Details ▸** opens the rest (fit to my hand, typed and spoken commands, the full gesture list,
settings), so while you work with your hands only the camera window is on screen.

**Guided first run.** The first time you start the camera, a guide walks through show your hand, rotate, move, zoom and roll,
point, pick, reset, lock and unlock. Each step finishes only when you actually do the gesture (a progress bar fills while you hold
it), so you learn by doing; "Skip step" and "End guide" are always there. It is not shown again once finished or ended
(remembered in `localStorage` key `vizu.gesture.toured`); "Take the guided tour again" is under Details. At the end it offers
"Fit to my hand".

A ring in the 3D view follows your hand: filled when you have hold of the molecule, dashed when locked, small when pointing.

Rotate, move and zoom speed, mirroring and the spin-on-release can be changed in the card.

- **Fit to my hand (10 s).** Shows three poses (pinch, fist, open hand), measures them, and sets the pinch and finger thresholds
  between what "on" and "off" looked like for your hand. If two poses look alike or too little was seen, it says so and keeps the
  old values. The result is kept in this browser (`localStorage`) and can be put back to the standard values.
- **Typed and spoken commands.** The box in the card takes phrases such as "zoom to the ligand", "show the interface", "reset the
  view", "lock". It matches words against the Ctrl+K command list and refuses anything vague rather than guessing; a command that
  cannot run says why. "Listen for commands" is off until pressed and uses the browser's own speech recognition: in Chrome and Edge
  the sound of your voice goes to the browser maker's speech service. The camera picture is never sent.

- **Privacy.** Tracking runs in the page (MediaPipe Hand Landmarker). The picture is not recorded or sent anywhere, and the
  model and its WebAssembly runtime are served by the app itself, not a CDN. `apps/web/public/models/README.md` records where the
  model file came from and its checksum.
- **Needs** a camera and https or localhost. A blocked, missing or busy camera, and a missing model file, each show their own message.
- **Not verified.** The tests use a fake camera and made-up hand landmarks, so they prove that gestures move the real 3D camera in
  the right direction and that the tracker starts and stops. They cannot show that MediaPipe finds your hand in your light, or that
  the pinch and fist thresholds suit your hand; those numbers were tuned on synthetic geometry (`packages/gestures/src/classify.ts`).
  If a gesture is hard to trigger, report which one and what the status line said.

## Hosting the static build

`apps/web/dist` is plain static files; any static host works (nginx, S3 + CDN, GitHub Pages, an intranet share).

- Serve `.wasm` as `application/wasm` (RDKit's chemistry engine). Most hosts do; if the molecule panel shows "Chemistry
  engine error", this is the first thing to check.
- Use HTTPS (or localhost): the clipboard button of the share link and some GPU features need a secure context.
- Mol* fetches structures from `models.rcsb.org`. On an isolated network, mirror BinaryCIF files and point the viewer at
  them (`?url=`), or add a mirror to `ComplexView.load`; nothing else leaves the browser.
- The service allows browser calls only from `localhost:5173/4173` by default. For another origin set
  `VIZU_NUMBERING_CORS=https://your-host` when starting it.
- For server-side still pictures set `VIZU_VIEWER_URL` to where the viewer is served and have Edge or Chrome installed on
  the service machine (`VIZU_BROWSER_CHANNEL`, default `msedge`).

## The sidebar: collapsible blocks

**Structure & molecule** is a stack of blocks, each a card with a title and a one-line summary on its header (for example
"Interactions · 12 interactions · 9 residues"): **Open**, **Structure**, **Molecule**, **Interactions**, **Select & style**,
**Share & export** and **More tools** (compare compounds, build a peptide, import a PyMOL or ChimeraX script, paste a SMILES). A block
appears only when it applies, so before a ligand is chosen you see just Open and More tools. Several blocks can be open at once; your
choice is remembered in this browser (`vizu.blocks`), **Fold all** gives a one-screen overview, and commands (Ctrl+K) that jump to a
tool open the block it lives in. The Open block folds itself once an entry has loaded, unless you set it yourself.

## Ligand interactions: labelled in 3D, a 2D map, a pose check

Choose a ligand in a PDB entry and the **Contacts with this ligand** section lists every interaction with the protein, found from
the coordinates and the ligand's chemistry (donors, acceptors, charged groups and rings are read from the ligand, hydrogens are not
placed):

| | Kind | Rule (conventional round numbers, not tuned to any data set) |
|---|---|---|
| Classical | Hydrogen bond | donor and acceptor heavy atoms 2.5 to 3.5 Å apart, one able to give and the other to take a hydrogen (angle not checked) |
| Classical | Salt bridge | oppositely charged groups (carboxylate, sulfonate, phosphate, ammonium, guanidine, amidine, Lys, Arg, Asp, Glu) within 4.0 Å |
| Classical | Metal coordination | ligand N, O or S within 2.8 Å of a metal ion |
| Non-classical | Hydrophobic contact | apolar ligand carbon and apolar side-chain carbon 3.3 to 4.0 Å apart; one line per residue |
| Non-classical | π–π stacking | ring centres within 5.5 Å, parallel (under 30°) or T-shaped |
| Non-classical | Cation–π | Lys/Arg cation, or a ligand cation, within 6.0 Å of a ring centre and within 30° of its axis |
| Non-classical | Halogen bond | ligand Cl, Br or I within 3.5 Å of an O, N or S, with the C–X···A angle at least 140° |

**Pocket view.** Choosing a ligand flies the camera into its pocket, looking from outside the protein towards it with the ligand
across the screen. The ribbon is faded (switch: **Fade protein**), the ligand is drawn with purple carbons (or by part, for a
degrader) and the contact residues as grey-carbon sticks. Each interaction is a **dashed 3D line coloured by kind**. Residue names
and distances are drawn **as labels over the canvas at a fixed, readable size**. Residue names are placed first and the shortest
distances next, and a label that would overlap another is hidden rather than drawn on top. **Labels and lines** switches them off.
The sidebar lists **one row per residue**, classical contacts first, with a chip per interaction in its line style and colour (the
atoms and exact distance are in its tooltip). Hovering a row highlights the residue, and clicking selects it. Once a ligand's
results are shown, the Structure and Molecule blocks fold themselves unless you opened them yourself. The **Interaction map (2D)** draws the
ligand flat with the residues around it, a line per interaction in the same colours (colour-blind-safe), and a legend. **Save PNG
(300 dpi)** writes the map at 7 in or 3.5 in wide (2100 or 1050 pixels) with the resolution recorded in the file, so Word, PowerPoint
and journal upload checks read it as 300 dpi; **Save SVG** keeps it as vector art.

**PoseBusters** (BSD-3) runs in the local service (`uv pip install posebusters` in `services/numbering`, about 2 packages). The viewer
sends the pocket (residues within 20 Å of the ligand) and the ligand; the service answers with 12 checks: chemically valid, one
connected molecule, bond lengths and angles, no clash inside the ligand, flat aromatic rings, double bonds flat, internal strain,
within reach of the protein, no clash with the protein, little volume overlap. The line under the summary says how many passed and
which failed. PoseBusters checks that a pose is physically plausible; **it does not name interactions**, so the kinds above come from
the viewer's own rules. A failed check is a flag to look closer (resolution, alternative positions of the ligand), not proof of error.
Without the service or without PoseBusters the contacts, lines and map still work and the line says why.

**Not looked for:** water-mediated bridges, C–H···O contacts, amide–π and sulfur–π contacts, hydrogen-bond angles. **Not verified:**
the rules against a reference tool such as PLIP on a set of structures; they were checked on 1CBS (the Arg132 and Tyr134 contacts match
the distances measured in the file, and PoseBusters passes the pose) and on made-up geometry for the other kinds.

## Display quality: Auto, Low, Medium, High

The **Display quality** selector (Views ▾ menu, or Ctrl+K and type "quality" or "blurry") sets how sharply the molecule is drawn. The choice is
kept in this browser (`vizu.quality`); `?quality=high` in a link sets it for that visit.

| Level | Drawn at | Extras |
|---|---|---|
| Low | 1 pixel per screen pixel | fast edge smoothing only |
| Medium | follows the screen, up to 1.5 | smooth edges, outlines |
| High | follows the screen, up to 2, never below 1.5 | smooth edges, outlines, soft shadows between atoms, finest surfaces |
| Auto (default) | chosen from this computer by a short test | lowered when frames are slow, raised again when they are not |

In Auto, quality is lowered only while the view moves: once the camera has been still for a moment the picture is drawn again at
the tier's full quality (the status chip says "sharp when still"). The status is a small chip (`T2 · Quality: Auto`); click it
for the graphics details. Below 1200 px wide the floating 2D drawing starts collapsed, so it does not cover the view.
Low, Medium and High are fixed: the frame governor leaves them alone, so the picture does not get softer under load, but a weak
graphics card may then feel slow (choose a lower level). A bug that made every level blurry on high-resolution screens is fixed:
"full resolution" used to be drawn at half the screen's own sharpness on a 2x display. Not checked: frame rates of High on real
hardware (tests ran on the software rasteriser and one GPU) and how much sharper it looks to a person; sharpness here is the number of
pixels drawn, measured in the tests.

## What the viewer does when hardware is limited

Tiers T0 to T3 are chosen from probes and a short benchmark; a frame governor lowers quality (resolution, SSAO, outlines)
under load and recovers (in Auto only). WebGL2 context loss is handled. Without WebGL2 the structure panel and 2D drawings still work,
and if the local service is running the page shows one rendered picture of the same view (not interactive).

## Tests

```bash
npx tsc -b
npx vitest run                       # unit tests (selection language, ternary roles, chemistry, scenes, antibodies, hand gestures)
npx playwright test                  # browser matrix: Edge GPU + Edge software rasteriser (builds and previews the app)
COMPAT_MOBILE=1 npx playwright test --project=phone-chromium   # Pixel 7 emulation
COMPAT_ALL=1 npx playwright test     # adds Firefox and WebKit after: npx playwright install firefox webkit
cd services/numbering && .venv/Scripts/python.exe -m pytest
cd python && ../services/numbering/.venv/Scripts/python.exe -m pytest    # the vizu package (needs anywidget for the widget tests)
```

Tests marked LIVE need the service on port 8765 and skip themselves when it is not running. The still-picture test also
needs `VIZU_VIEWER_URL=http://localhost:4173` on the service.

## Credits

GiriBio3DViz was developed with domain expertise from **Girinath G Pillai**
([GitHub](https://github.com/giribio) · [LinkedIn](https://www.linkedin.com/in/giribio)) and with assistance from AI (Claude, by
Anthropic). A short splash with these credits shows at launch (about 2.5 s; any click or key closes it, it never blocks the app,
`?splash=0` skips it and embed mode never shows it). **Help ▸ About and credits** lists the people, the keyboard shortcuts, and
the software and data the app is built on with their licences and citations (`apps/web/src/credits.ts`; update it when a
dependency changes). Internal names (`@vizu/*` packages, `vizu.*` browser storage keys, the `vizu` Python import and the
`vizu-scene` link format) are unchanged, so saved views, settings and existing share links keep working.

## Data and licences

PDB entries and ChEMBL structures in `tests/fixtures` and `packages/chem/src/protac-fixtures.ts` are public data fetched
from RCSB (CC0) and ChEMBL (CC BY-SA); IDs are recorded next to them. PROTAC-DB / PROTAC-8K data is not in this
repository. Antibody numbering uses ANARCI (BSD-3) on pyhmmer (MIT); AntPACK was rejected because it needs a vendor key
(see `services/numbering/README.md`).
