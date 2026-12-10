/**
 * Who made GiriBio3DViz and what it is built on. Versions and licences were read from the installed packages (December 2026);
 * update them here when a dependency changes. Only software the app itself uses is listed.
 */
export const APP_NAME = 'GiriBio3DViz';
export const TAGLINE = '3D molecular viewer for degraders, glues, antibodies, peptides and conjugates';

export const AUTHOR = {
  name: 'Girinath G Pillai',
  role: 'Developed with domain expertise from',
  links: [
    { label: 'GitHub', href: 'https://github.com/giribio' },
    { label: 'LinkedIn', href: 'https://www.linkedin.com/in/giribio' },
  ],
};
export const AI_NOTE = 'and with assistance from AI (Claude, by Anthropic).';

export interface Credit { name: string; what: string; licence: string; href: string; cite?: string }
export interface CreditGroup { title: string; items: Credit[] }

export const CREDITS: CreditGroup[] = [
  {
    title: '3D viewer and chemistry (in the browser)',
    items: [
      { name: 'Mol* 5.9.0', what: '3D rendering of structures, selections and measurements', licence: 'MIT', href: 'https://molstar.org', cite: 'Sehnal D. et al. Mol* Viewer: modern web app for 3D visualization and analysis of large biomolecular structures. Nucleic Acids Res. 49, W431–W437 (2021).' },
      { name: 'RDKit 2026.09 (WebAssembly)', what: 'chemistry: parsing, rings, 2D drawings, substructure search', licence: 'BSD-3-Clause', href: 'https://www.rdkit.org' },
      { name: 'MediaPipe Tasks Vision 0.10 and Hand Landmarker model', what: 'hand tracking for gesture control', licence: 'Apache-2.0', href: 'https://ai.google.dev/edge/mediapipe' },
      { name: 'React 18', what: 'used by the Mol* interface', licence: 'MIT', href: 'https://react.dev' },
    ],
  },
  {
    title: 'Local service (optional)',
    items: [
      { name: 'PoseBusters 0.6.5', what: 'pose validity checks', licence: 'BSD-3-Clause', href: 'https://github.com/maabuu/posebusters', cite: 'Buttenschoen M., Morris G. M., Deane C. M. PoseBusters: AI-based docking methods fail to generate physically valid poses or generalise to novel sequences. Chem. Sci. 15, 3130–3139 (2024).' },
      { name: 'ANARCI', what: 'antibody and T-cell receptor numbering', licence: 'BSD-3-Clause', href: 'https://github.com/oxpig/ANARCI', cite: 'Dunbar J., Deane C. M. ANARCI: antigen receptor numbering and receptor classification. Bioinformatics 32, 298–300 (2016).' },
      { name: 'pyhmmer 0.12', what: 'runs the HMMER searches for ANARCI', licence: 'MIT', href: 'https://github.com/althonos/pyhmmer' },
      { name: 'AbNumber CDR tables', what: 'CDR boundary definitions', licence: 'MIT', href: 'https://github.com/prihoda/AbNumber' },
      { name: 'RDKit 2026.09 (Python)', what: '3D conformers from SMILES; molecules for PoseBusters', licence: 'BSD-3-Clause', href: 'https://www.rdkit.org' },
      { name: 'FastAPI and Uvicorn', what: 'the service\'s web interface', licence: 'MIT; BSD-3-Clause', href: 'https://fastapi.tiangolo.com' },
      { name: 'Playwright', what: 'server-side still pictures', licence: 'Apache-2.0', href: 'https://playwright.dev' },
    ],
  },
  {
    title: 'Desktop, notebooks, build and tests',
    items: [
      { name: 'Electron 33', what: 'the desktop app', licence: 'MIT', href: 'https://www.electronjs.org' },
      { name: 'anywidget', what: 'the Jupyter widget', licence: 'MIT', href: 'https://anywidget.dev' },
      { name: 'Vite, TypeScript, Sass', what: 'build', licence: 'MIT; Apache-2.0; MIT', href: 'https://vite.dev' },
      { name: 'Vitest, Playwright, pytest', what: 'tests', licence: 'MIT; Apache-2.0; MIT', href: 'https://vitest.dev' },
    ],
  },
  {
    title: 'Data and design',
    items: [
      { name: 'RCSB Protein Data Bank', what: 'experimental structures', licence: 'CC0 1.0', href: 'https://www.rcsb.org', cite: 'Berman H. M. et al. The Protein Data Bank. Nucleic Acids Res. 28, 235–242 (2000).' },
      { name: 'AlphaFold Protein Structure Database', what: 'predicted models (EMBL-EBI and Google DeepMind)', licence: 'CC BY 4.0', href: 'https://alphafold.ebi.ac.uk' },
      { name: 'ChEMBL', what: 'example degraders and their activities', licence: 'CC BY-SA 3.0', href: 'https://www.ebi.ac.uk/chembl' },
      { name: 'Okabe–Ito palette', what: 'colours that stay distinct for colour-vision deficiencies', licence: 'public', href: 'https://jfly.uni-koeln.de/color/' },
    ],
  },
];

export const SHORTCUTS: [string, string][] = [
  ['Ctrl K', 'Find any feature by name'],
  ['Ctrl Z / Ctrl Shift Z', 'Undo / redo a camera move'],
  ['Esc', 'Close a menu, dialog or the palette'],
  ['Drag · scroll · right-drag', 'Rotate · zoom · move the 3D view'],
];
