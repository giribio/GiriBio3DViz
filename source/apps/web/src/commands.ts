/**
 * The feature list: every command the palette offers, with the condition each one needs. Order and wording here are what a
 * person sees, so each title says what happens, in the words a scientist would use.
 */
import { CONJUGATES, PEPTIDES } from '@vizu/chem';
import { isPdbId, parseAlphaFoldId } from '@vizu/core';
import type { Command } from './palette';
import type { PanelApi } from './panel';
import { START_COMMAND, type ServiceState } from './services';
import type { ViewsApi } from './views-ui';

export interface Deps { panel: PanelApi; services: () => ServiceState; goHome: () => void; gestures?: () => void; views?: ViewsApi; figure?: { open(): void }; quality?: { level(): string; set(l: 'auto' | 'low' | 'medium' | 'high'): void }; credits?: { open(section?: 'about' | 'shortcuts' | 'libraries'): void } }

const pep = (name: string) => PEPTIDES.find((p) => p.name === name)!.smiles;
const adc = (name: string) => CONJUGATES.find((c) => c.name.startsWith(name))!.smiles;

export function buildCommands(d: Deps): Command[] {
  const caps = () => d.panel.capabilities();
  const needLoaded = () => (caps().loaded ? null : 'Open a structure first');
  const needLigand = () => (!caps().loaded ? 'Open a structure first' : caps().ligandChosen ? null : 'Choose a ligand first');
  const needService = (feature: keyof ServiceState['features'], what: string) => () => {
    const s = d.services();
    if (s.url === null) return `${what} needs the local service, which is switched off`;
    if (!s.checked) return null;
    return s.up && s.features[feature] ? null : `${what} needs the local service (not running): see Home`;
  };
  const cmd = (id: string, group: string, title: string, run: Command['run'], extra: Partial<Command> = {}): Command => ({ id, group, title, run, ...extra });

  return [
    // ---- open
    cmd('open-degrader', 'Open', 'Example: degrader complex (MZ1, PDB 5T35)', () => d.panel.loadPdb('5T35'), { keywords: 'protac ternary vhl brd4 e3 ligase' }),
    cmd('open-glue', 'Open', 'Example: molecular glue (CC-885, PDB 5HXB)', () => d.panel.loadPdb('5HXB'), { keywords: 'cereblon gspt1 crbn' }),
    cmd('open-glue2', 'Open', 'Example: molecular glue (rapamycin, PDB 2FAP)', () => d.panel.loadPdb('2FAP'), { keywords: 'fkbp frb' }),
    cmd('open-antibody', 'Open', 'Example: antibody Fab (trastuzumab, PDB 1N8Z)', () => d.panel.loadPdb('1N8Z'), { keywords: 'cdr paratope epitope her2' }),
    cmd('open-alphafold', 'Open', 'Example: AlphaFold model (human p53)', () => d.panel.loadPdb('P04637'), { keywords: 'plddt confidence prediction' }),
    cmd('open-nmr', 'Open', 'Example: NMR ensemble with several models (PDB 1D3Z)', () => d.panel.loadPdb('1D3Z'), { keywords: 'models pose ensemble' }),
    cmd('open-peptide', 'Open', 'Example: peptide (oxytocin)', () => d.panel.showMolecule(pep('oxytocin'), 'oxytocin'), { keywords: 'helm disulfide residues' }),
    cmd('open-cyclosporin', 'Open', 'Example: cyclic N-methylated peptide (cyclosporine A)', () => d.panel.showMolecule(pep('cyclosporine A'), 'cyclosporine A'), { keywords: 'macrocycle d-amino acid' }),
    cmd('open-adc', 'Open', 'Example: ADC drug-linker (vedotin)', () => d.panel.showMolecule(adc('vedotin'), 'vedotin'), { keywords: 'conjugate payload mmae linker' }),
    cmd('import', 'Open', 'Import a PyMOL or ChimeraX script', () => { d.panel.reveal('import'); }, { keywords: 'pml cxc session' }),
    cmd('paste', 'Open', 'Paste a SMILES or mol block', () => { d.panel.reveal('molecule'); }, { keywords: 'molecule structure' }),
    cmd('peptide-build', 'Open', 'Build a peptide from a sequence or HELM', () => { d.panel.reveal('peptide'); }),
    cmd('sar', 'Open', 'Compare compounds in a table (SAR)', () => { d.panel.reveal('sar'); }, { keywords: 'activity properties csv' }),
    cmd('sar-example', 'Open', 'Compare the ChEMBL degraders in a table', () => { d.panel.reveal('sar'); d.panel.trigger('sar-example'); }),
    cmd('home', 'Open', 'Go to the start screen', d.goHome, { keywords: 'examples help' }),
    // ---- analyse
    cmd('select', 'Analyse', 'Select atoms with an expression', () => { d.panel.reveal('select'); }, { unavailable: needLoaded, keywords: 'selection pymol chimerax vmd ternary ab' }),
    cmd('ligands', 'Analyse', 'Choose a ligand and see its 2D drawing', () => { d.panel.reveal('ligands'); }, { unavailable: needLoaded }),
    cmd('contacts', 'Analyse', 'Show the residues in contact with the ligand', () => { d.panel.reveal('contacts'); }, { unavailable: needLigand, keywords: 'polar hydrophobic stacking interactions' }),
    cmd('interface', 'Analyse', 'Show the interface residues in 3D', () => { d.panel.trigger('interface'); }, { unavailable: () => (!caps().loaded ? 'Open a structure first' : caps().ternaryOrGlue ? null : 'Needs a degrader or a molecular glue with two proteins around it'), keywords: 'target ligase protein-protein' }),
    cmd('cdrs', 'Analyse', 'Show the antibody CDRs in 3D', () => { d.panel.reveal('antibody'); d.panel.trigger('cdrs'); }, { unavailable: () => (!caps().loaded ? 'Open a structure first' : caps().antibody ? null : (!d.services().checked ? 'No antibody chains recognised in this entry' : d.services().up ? 'No antibody chains found in this entry' : 'No antibody found: CDR numbering needs the local service (not running)')), keywords: 'complementarity numbering imgt kabat chothia' }),
    cmd('paratope', 'Analyse', 'Show paratope and epitope', () => { d.panel.reveal('antibody'); d.panel.trigger('paratope'); }, { unavailable: () => (caps().antibody ? null : 'Needs an antibody with an antigen'), keywords: 'antigen contact' }),
    cmd('liabilities', 'Analyse', 'Show sequence liabilities in the CDRs', () => { d.panel.reveal('antibody'); d.panel.trigger('liabilities'); }, { unavailable: () => (caps().antibody ? null : 'Needs an antibody'), keywords: 'deamidation isomerisation oxidation glycosylation developability' }),
    cmd('confidence', 'Analyse', 'Colour by model confidence (pLDDT)', () => { d.panel.trigger('confidence'); }, { unavailable: () => (caps().predicted ? null : 'Needs an AlphaFold model'), keywords: 'alphafold prediction' }),
    cmd('models', 'Analyse', 'Step through the models of this entry', () => { d.panel.reveal('models'); }, { unavailable: () => (caps().models ? null : 'This entry has a single model') }),
    cmd('generate-3d', 'Analyse', 'Build 3D conformers from a SMILES', () => { d.panel.reveal('molecule'); }, { unavailable: () => (caps().smiles ? needService('embed3d', '3D from SMILES')() : 'Paste a SMILES first'), keywords: 'embed conformer' }),
    // ---- share
    cmd('share-link', 'Share', 'Copy a link to this view', () => { d.panel.reveal('share'); d.panel.trigger('share-link'); }, { unavailable: needLoaded, keywords: 'url scene' }),
    cmd('png', 'Share', 'Save a picture of the 3D view (PNG)', () => { d.panel.trigger('png'); }, { unavailable: needLoaded, keywords: 'image screenshot export' }),
    ...(d.figure ? [cmd('figure', 'Share', 'Save a large figure (bigger size, transparent or white background)', () => { d.figure!.open(); }, { unavailable: needLoaded, keywords: 'picture image png export publication paper slide high resolution transparent' })] : []),
    cmd('svg', 'Share', 'Save the 2D drawing (SVG)', () => { d.panel.trigger('svg'); }, { unavailable: () => (caps().molecule ? null : 'Needs a molecule drawing'), keywords: 'image export' }),
    cmd('pml', 'Share', 'Export a PyMOL script (.pml)', () => { d.panel.reveal('share'); d.panel.trigger('pml'); }, { unavailable: needLoaded }),
    cmd('cxc', 'Share', 'Export a ChimeraX script (.cxc)', () => { d.panel.reveal('share'); d.panel.trigger('cxc'); }, { unavailable: needLoaded }),
    // ---- view
    cmd('zoom-complex', 'View', 'Zoom to the whole structure', () => { d.panel.trigger('zoom-complex'); }, { unavailable: needLoaded }),
    cmd('zoom-ligand', 'View', 'Zoom to the ligand', () => { d.panel.trigger('zoom-ligand'); }, { unavailable: needLigand }),
    cmd('panel', 'View', 'Open the side panel', () => { d.panel.open(); }),
    ...(d.views ? viewCommands(d.views, needLoaded) : []),
    ...(d.quality ? qualityCommands(d.quality) : []),
    ...(d.gestures ? [cmd('gestures', 'View', 'Move the molecule with your hands (camera)', d.gestures, { keywords: 'hand gesture webcam camera rotate zoom pan touchless' })] : []),
    ...(d.credits ? [
      cmd('credits', 'Help', 'About and credits (people, software, data)', () => { d.credits!.open('about'); }, { keywords: 'licence license author girinath pillai thanks citation libraries' }),
      cmd('shortcuts', 'Help', 'Keyboard shortcuts', () => { d.credits!.open('shortcuts'); }, { keywords: 'keys hotkeys mouse' }),
    ] : []),
    cmd('start-service', 'Help', 'How to start the local service', () => { d.goHome(); }, { keywords: START_COMMAND + ' numbering 3d render' }),
  ];
}

/** display quality: sharper or faster drawing of the molecule */
function qualityCommands(q: NonNullable<Deps['quality']>): Command[] {
  const kw = 'quality sharp blurry resolution smooth fast graphics display';
  const mk = (l: 'auto' | 'low' | 'medium' | 'high', title: string): Command => ({
    id: `quality-${l}`, group: 'View', title, keywords: kw, run: () => { q.set(l); },
    unavailable: () => (q.level() === l ? 'Already in use' : null),
  });
  return [
    mk('high', 'Display quality: High (sharpest)'),
    mk('medium', 'Display quality: Medium'),
    mk('low', 'Display quality: Low (fastest)'),
    mk('auto', 'Display quality: Auto (follows this computer)'),
  ];
}

/** undo / redo of the camera, saving the view, and one "go to" command per saved view */
function viewCommands(v: ViewsApi, needLoaded: () => string | null): Command[] {
  const mk = (id: string, title: string, run: Command['run'], extra: Partial<Command> = {}): Command => ({ id, group: 'View', title, run, ...extra });
  return [
    mk('view-undo', 'Undo the last view change', () => { v.undo(); }, { unavailable: () => (v.canUndo() ? null : 'No earlier view yet'), keywords: 'back previous camera ctrl z' }),
    mk('view-redo', 'Redo the view change', () => { v.redo(); }, { unavailable: () => (v.canRedo() ? null : 'Nothing to redo'), keywords: 'forward next camera ctrl shift z' }),
    mk('view-save', 'Save this view with a name', () => { v.focusName(); }, { unavailable: needLoaded, keywords: 'bookmark camera remember' }),
    ...v.names().map((n, i) => mk(`view-go-${i}`, `Go to saved view: ${n}`, () => { v.go(n); }, { keywords: 'saved bookmark camera' })),
  ];
}

/** commands made from what the person typed */
export function commandsFromQuery(query: string, d: Deps): Command[] {
  const q = query.trim();
  if (!q) return [];
  const out: Command[] = [];
  const id = q.toUpperCase();
  if (isPdbId(id) || parseAlphaFoldId(id)) {
    out.push({ id: 'open-typed', group: 'Open', title: `Open ${id} ${isPdbId(id) ? '(PDB entry)' : '(AlphaFold model)'}`, run: () => d.panel.loadPdb(id) });
  }
  if (/^select\s+\S/i.test(q) || /[:{]/.test(q)) {
    const expr = q.replace(/^select\s+/i, '');
    out.push({
      id: 'select-typed', group: 'Analyse', title: `Select in 3D: ${expr}`,
      unavailable: () => (d.panel.capabilities().loaded ? null : 'Open a structure first'),
      run: async () => { d.panel.reveal('select'); await d.panel.select(expr); },
    });
  }
  return out;
}
