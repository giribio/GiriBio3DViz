#!/usr/bin/env node
/**
 * Build the installable release in release/GiriBio3DViz:
 *   - giribio3dviz/web/   the built viewer (npm run build)
 *   - vizu_numbering/     the local service (Python)
 *   - tests/              the service's tests and their data, plus the release's own smoke tests
 *   - licenses/           the licence text of every npm package whose code is in the built viewer
 *   - THIRD_PARTY_NOTICES.md, BUILD_INFO.json
 *   - source/             the source code, so anyone can rebuild, change and study it
 * Hand-written files (README, INSTALL, LICENSE, pyproject.toml, environment.yml, launchers, giribio3dviz/*.py) live in
 * release/GiriBio3DViz already and are kept.
 *
 *   node scripts/build-release.mjs            build everything
 *   node scripts/build-release.mjs --no-build reuse apps/web/dist (faster, when only docs or Python changed)
 */
import { execSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'release', 'GiriBio3DViz');
const WEB = join(ROOT, 'apps', 'web');
const REPORT = join(ROOT, 'release', '.third-party.json');
const noBuild = process.argv.includes('--no-build');
const log = (s) => console.log(`[release] ${s}`);

// ---- 1. the viewer
if (!noBuild) {
  log('building the viewer (npm run build)');
  execSync('npm run build', { cwd: ROOT, stdio: 'inherit', env: { ...process.env, GIRIBIO_THIRD_PARTY: REPORT } });
}
if (!existsSync(join(WEB, 'dist', 'index.html'))) throw new Error('apps/web/dist is missing: run without --no-build');
if (!existsSync(REPORT)) throw new Error('the third-party report is missing: run without --no-build');
const webOut = join(OUT, 'giribio3dviz', 'web');
rmSync(webOut, { recursive: true, force: true });
cpSync(join(WEB, 'dist'), webOut, { recursive: true });
log(`viewer: ${count(webOut)} files`);

// ---- 2. the service and the tests
const skip = (src) => !/__pycache__|\.pytest_cache|\.pyc$/.test(src);
rmSync(join(OUT, 'vizu_numbering'), { recursive: true, force: true });
cpSync(join(ROOT, 'services', 'numbering', 'vizu_numbering'), join(OUT, 'vizu_numbering'), { recursive: true, filter: skip });
mkdirSync(join(OUT, 'tests', 'data'), { recursive: true });
for (const f of ['test_engine.py', 'test_posebusters.py']) cpSync(join(ROOT, 'services', 'numbering', 'tests', f), join(OUT, 'tests', f));
cpSync(join(ROOT, 'services', 'numbering', 'tests', 'data'), join(OUT, 'tests', 'data'), { recursive: true, filter: skip });

// ---- 3. third-party licences of what is in the built viewer
const require = createRequire(join(WEB, 'package.json'));
const pkgs = JSON.parse(readFileSync(REPORT, 'utf8')).filter((p) => !p.startsWith('@vizu/'));
const licDir = join(OUT, 'licenses', 'npm');
rmSync(join(OUT, 'licenses'), { recursive: true, force: true });
mkdirSync(licDir, { recursive: true });
const rows = [];
for (const name of pkgs) {
  let dir;
  try { dir = dirname(require.resolve(`${name}/package.json`)); } catch { dir = join(ROOT, 'node_modules', ...name.split('/')); }
  const pj = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  const licFile = readdirSync(dir).find((f) => /^(licen[cs]e|copying|notice)(\..*)?$/i.test(f));
  let text = licFile ? readFileSync(join(dir, licFile), 'utf8') : null;
  if (!text && pj.license === 'Apache-2.0') {
    // the package declares Apache-2.0 but ships no text: include the standard licence text (from TypeScript's copy, which is the
    // unmodified Apache License 2.0), as the licence requires
    text = `${name} ${pj.version} is licensed under the Apache License, Version 2.0 (declared in its package.json).\nCopyright: see ${pj.homepage ?? 'the project'}.\n\n` + readFileSync(join(ROOT, 'node_modules', 'typescript', 'LICENSE.txt'), 'utf8');
  }
  const out = `${name.replace('/', '__')}.txt`;
  writeFileSync(join(licDir, out), text ?? `${name} ${pj.version}: licence "${pj.license ?? 'see package'}" (no licence file shipped in the package).\n`);
  const repo = typeof pj.repository === 'string' ? pj.repository : pj.repository?.url ?? pj.homepage ?? '';
  rows.push({ name, version: pj.version, license: typeof pj.license === 'string' ? pj.license : pj.license?.type ?? 'see file', repo: repo.replace(/^git\+/, '').replace(/\.git$/, ''), file: `licenses/npm/${out}` });
}
// the hand-tracking model is a file, not a package
const model = join(webOut, 'models', 'hand_landmarker.task');
const modelSha = existsSync(model) ? createHash('sha256').update(readFileSync(model)).digest('hex') : null;
log(`third-party packages in the viewer: ${rows.length}`);

// ---- 4. notices
const cell = (s) => String(s ?? '').replace(/\|/g, '\\|');
const notices = `# Third-party notices

GiriBio3DViz (MIT licence, see LICENSE) is built on the work of many others. This file lists what is **shipped in this release**
and what is **installed alongside it**, with licences. Thank you to all their authors.

## 1. Code in the built viewer (\`giribio3dviz/web\`)

These npm packages are compiled into the viewer's JavaScript and WebAssembly. Each one's licence text is in \`${'licenses/npm/'}\`.
The list is produced by the build itself (every package whose code is in the output), so it is complete for this build.

| Package | Version | Licence | Source | Text |
|---|---|---|---|---|
${rows.map((r) => `| ${cell(r.name)} | ${cell(r.version)} | ${cell(r.license)} | ${cell(r.repo)} | [${cell(r.file)}](${r.file}) |`).join('\n')}

## 2. Model shipped with the viewer

| File | What | Licence | Source |
|---|---|---|---|
| \`giribio3dviz/web/models/hand_landmarker.task\` | MediaPipe Hand Landmarker (float16), for hand-gesture control | Apache-2.0 (Google) | https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task |

SHA-256: \`${modelSha ?? 'not present'}\`. Model card: https://storage.googleapis.com/mediapipe-assets/MediaPipe%20BlazePalm%20Model%20Card%202021%2005%2007.pdf.
The Apache-2.0 licence text is in \`licenses/npm/@mediapipe__tasks-vision.txt\`.

## 3. Python packages installed by pip (not shipped here; pip installs each with its own licence files)

| Package | Used for | Licence | Source |
|---|---|---|---|
| FastAPI | the service's web interface | MIT | https://github.com/fastapi/fastapi |
| Uvicorn | web server | BSD-3-Clause | https://github.com/encode/uvicorn |
| Pydantic | request checking | MIT | https://github.com/pydantic/pydantic |
| RDKit | 3D conformers from SMILES; molecules for PoseBusters | BSD-3-Clause | https://github.com/rdkit/rdkit |
| ANARCI | antibody and T-cell receptor numbering | BSD-3-Clause | https://github.com/oxpig/ANARCI |
| pyhmmer | HMMER searches for ANARCI | MIT | https://github.com/althonos/pyhmmer |
| PoseBusters | pose validity checks | BSD-3-Clause | https://github.com/maabuu/posebusters |
| Biopython, NumPy, pandas, PyYAML and others | dependencies of the above | Biopython licence; BSD-3-Clause; BSD-3-Clause; MIT | their projects |
| Playwright (optional, \`stills\` extra) | a picture rendered by the service when a computer cannot draw 3D | Apache-2.0 | https://github.com/microsoft/playwright-python |

ANARCI's hidden Markov models are built from IMGT germline gene sequences (https://www.imgt.org); see the ANARCI project for the
terms of that data. The CDR boundary tables in \`vizu_numbering/engine.py\` are copied from AbNumber 0.4.4 (MIT,
https://github.com/prihoda/AbNumber).

## 4. Data the viewer fetches when you open a structure (not shipped)

| Source | What | Licence / terms |
|---|---|---|
| RCSB Protein Data Bank (https://www.rcsb.org) | experimental structures | CC0 1.0 |
| AlphaFold Protein Structure Database (https://alphafold.ebi.ac.uk) | predicted models | CC BY 4.0 (EMBL-EBI, Google DeepMind) |
| ChEMBL (https://www.ebi.ac.uk/chembl) | example degraders shipped as SMILES and activities | CC BY-SA 3.0 |

## 5. Design

Colours follow the Okabe–Ito palette (Okabe M., Ito K., *Color Universal Design*, 2002), chosen to stay distinct with
colour-vision deficiencies.

## 6. Citations

If GiriBio3DViz helps your work, please cite it (CITATION.cff) and the tools it rests on:

- Sehnal D. et al. Mol* Viewer: modern web app for 3D visualization and analysis of large biomolecular structures. *Nucleic Acids Res.* 49, W431–W437 (2021).
- RDKit: Open-source cheminformatics. https://www.rdkit.org
- Buttenschoen M., Morris G. M., Deane C. M. PoseBusters: AI-based docking methods fail to generate physically valid poses or generalise to novel sequences. *Chem. Sci.* 15, 3130–3139 (2024).
- Dunbar J., Deane C. M. ANARCI: antigen receptor numbering and receptor classification. *Bioinformatics* 32, 298–300 (2016).
- Larralde M., Zeller G. PyHMMER: a Python library binding to HMMER for efficient sequence analysis. *Bioinformatics* 39, btad214 (2023).
- Berman H. M. et al. The Protein Data Bank. *Nucleic Acids Res.* 28, 235–242 (2000).
- Varadi M. et al. AlphaFold Protein Structure Database. *Nucleic Acids Res.* 50, D439–D444 (2022).
- Zdrazil B. et al. The ChEMBL Database in 2023. *Nucleic Acids Res.* 52, D1180–D1192 (2024).
- Lugaresi C. et al. MediaPipe: A Framework for Building Perception Pipelines. arXiv:1906.08172 (2019).
`;
writeFileSync(join(OUT, 'THIRD_PARTY_NOTICES.md'), notices);

// ---- 5. the source, so it can be rebuilt and changed
const SRC = join(OUT, 'source');
rmSync(SRC, { recursive: true, force: true });
const EXCLUDE = /(^|[\\/])(node_modules|dist|\.venv|test-results|playwright-report|release|\.pytest_cache|__pycache__|\.claude|\.vite)([\\/]|$)|\.pyc$|uvicorn\.log$/;
const take = ['apps', 'packages', 'services', 'python', 'scripts', 'tests', 'Molecular 3D Viewer Gap Analysis and Product Spec.md', 'package.json', 'package-lock.json', 'tsconfig.json', 'tsconfig.base.json', 'vitest.config.ts', 'playwright.config.ts', 'README.md'];
for (const t of take) {
  const from = join(ROOT, t);
  if (!existsSync(from)) continue;
  cpSync(from, join(SRC, t), { recursive: true, filter: (s) => !EXCLUDE.test(relative(ROOT, s)) });
}
// the release's hand-written files, so scripts/build-release.mjs works from the source copy too
const HAND = ['LICENSE', 'README.md', 'INSTALL.md', 'CITATION.cff', 'CHANGELOG.md', '.gitignore', 'pyproject.toml', 'requirements.txt',
  'requirements-lock.txt', 'environment.yml', 'run-windows.bat', 'run-unix.sh', 'run-macos.command',
  'giribio3dviz/__init__.py', 'giribio3dviz/__main__.py', 'giribio3dviz/server.py', 'tests/test_release.py'];
for (const f of HAND) if (existsSync(join(OUT, f))) cpSync(join(OUT, f), join(SRC, 'release', 'GiriBio3DViz', f));
// the downloaded MediaPipe runtime is copied in by the build; the model stays (it is not on npm)
rmSync(join(SRC, 'apps', 'web', 'public', 'mediapipe'), { recursive: true, force: true });
log(`source: ${count(SRC)} files`);

// ---- 6. Windows launcher with Windows line endings; build info
const bat = join(OUT, 'run-windows.bat');
writeFileSync(bat, readFileSync(bat, 'utf8').replace(/\r?\n/g, '\r\n'));
const version = /__version__ = "([^"]+)"/.exec(readFileSync(join(OUT, 'giribio3dviz', '__init__.py'), 'utf8'))?.[1];
writeFileSync(join(OUT, 'BUILD_INFO.json'), JSON.stringify({
  name: 'GiriBio3DViz', version, built: new Date().toISOString(), node: process.version,
  viewerFiles: count(webOut), thirdPartyPackages: rows.length, handModelSha256: modelSha,
}, null, 2) + '\n');
log(`done: ${relative(ROOT, OUT)} (${(size(OUT) / 1e6).toFixed(1)} MB)`);

function count(dir) { let n = 0; for (const f of readdirSync(dir, { recursive: true })) if (statSync(join(dir, String(f))).isFile()) n++; return n; }
function size(dir) { let n = 0; for (const f of readdirSync(dir, { recursive: true })) { const s = statSync(join(dir, String(f))); if (s.isFile()) n += s.size; } return n; }
void sep;
