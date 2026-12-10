// A whole PDB entry in Mol*: chains, ligands, role colouring, and atom links for a ligand inside it.
// Part of @vizu/core, the only package allowed to import molstar.
import type { PluginUIContext } from 'molstar/lib/mol-plugin-ui/context';
import type { StateObjectSelector } from 'molstar/lib/mol-state';
import { MmcifFormat } from 'molstar/lib/mol-model-formats/structure/mmcif';
import { Structure, StructureElement, StructureProperties as SP, Unit } from 'molstar/lib/mol-model/structure';
import { StructureSelection } from 'molstar/lib/mol-model/structure/query';
import { Script } from 'molstar/lib/mol-script/script';
import { MolScriptBuilder as MS } from 'molstar/lib/mol-script/language/builder';
import { Color } from 'molstar/lib/mol-util/color';
import type { AtomRec, ChainRole, ResidueRef } from '@vizu/ternary';
import type { AtomKind, AtomTable } from '@vizu/select';
import { Sequence } from 'molstar/lib/mol-model/sequence';
import { MoleculeView, atomsExpr } from './molecule';
import { LabelOverlay, type OverlayLabel } from './label-overlay';
import { Vec3 } from 'molstar/lib/mol-math/linear-algebra';
import { PLDDT_BANDS, bandFractions, bandRuns, type ResidueConfidence } from './confidence';

export type ChainKind = 'polymer' | 'ligand' | 'ion' | 'water' | 'branched' | 'other';

export interface ChainInfo {
  /** label_asym_id (unique per chain instance, also for ligands) */
  id: string;
  /** author chain id, what most people recognise (e.g. "A") */
  authId: string;
  entityId: string;
  description: string;
  kind: ChainKind;
  /** three-letter component id for single-residue chains (ligands, waters) */
  compId: string;
  heavyAtoms: number;
}

export interface ComplexSummary {
  /** upper-case PDB id */
  id: string;
  title: string;
  chains: ChainInfo[];
  ligands: ChainInfo[];
  /** chain instances in the file that are not shown because Mol* displays the biological assembly (crystal copies) */
  hiddenChains: number;
}

export interface LigandData {
  asymId: string;
  compId: string;
  /** V2000 molfile built from the loaded structure itself (coordinates, bond orders, formal charges) */
  molblock: string;
  symbols: string[];
  coords: [number, number, number][];
  /** RDKit atom index -> Mol* source index */
  toSource: number[];
}

export interface PaintOptions {
  /** label_asym_id -> role. Without it, polymers are coloured by chain. */
  roles?: Record<string, ChainRole>;
  /** the ligand shown in detail, coloured by part (parts in RDKit atom indices) */
  ligand?: { asymId: string; toSource: number[]; parts: { label: string; atoms: number[]; color: number }[] };
  /** residues to show as sticks, per side of the interface */
  interface?: { poi: ResidueRef[]; e3: ResidueRef[] } | null;
  /** colour polymer residues by model confidence (pLDDT, read from the B-factor column of a predicted model) */
  confidence?: boolean;
  /** explicit colour for chains (label_asym_id); wins over roles. Used for antibody heavy/light/antigen. */
  chains?: Record<string, { label: string; color: number }>;
  /** extra representations over arbitrary atoms (atom-table indices): CDRs, a user's styled selection, ... */
  extras?: ExtraRep[];
  /** pocket view: the protein ribbon is faded so the ligand and the residues around it are what you see */
  fadeProtein?: boolean;
}

/** carbon colour of the chosen ligand: a purple no interaction line, role or chain colour uses */
export const LIGAND_CARBON = 0x7b3fa0;
/** carbon colour of the residues around a ligand: neutral grey, so the ligand stands out */
export const POCKET_CARBON = 0x9a9a9a;

/** a dashed distance line between two groups of atoms (atom-table indices), with its text, drawn in 3D */
export interface InteractionLine { a: number[]; b: number[]; text: string; color: number }
/** a text label at a group of atoms (atom-table indices) */
export interface AtomLabel { atoms: number[]; text: string; color?: number }

export interface ExtraRep {
  id: string;
  label: string;
  /** atom-table indices */
  atoms: number[];
  type: 'ball-and-stick' | 'spacefill' | 'molecular-surface' | 'cartoon';
  /** 0xRRGGBB, or 'element' for the usual element colours */
  color: number | 'element';
  /** with 'element': one colour for the carbons */
  carbon?: number;
}

export interface PolymerSequence {
  asym: string;
  authId: string;
  entityId: string;
  description: string;
  kind: 'protein' | 'nucleic';
  /** the ENTITY sequence (every residue of the chain, including ones too disordered to see in the crystal) */
  sequence: string;
}

export type PdbLoadErrorCode = 'invalid-id' | 'not-found' | 'network' | 'parse';
export class PdbLoadError extends Error {
  constructor(public readonly code: PdbLoadErrorCode, message: string) {
    super(message);
    this.name = 'PdbLoadError';
  }
}

/** Protein tints (light, so the saturated ligand-part colours stand out); the ligand palette lives in @vizu/chem. */
export const ROLE_COLORS: Record<ChainRole, number> = {
  poi: 0x8fd3b8, // light green: the colour family of the warhead
  e3: 0x8fbfe3, // light blue: the colour family of the E3 ligand
  'e3-partner': 0xc4d9ee, // paler blue
  other: 0xcfcfcf, // grey
};
const INTERFACE_COLORS = { poi: 0x2e8b6e, e3: 0x3a7cb8 };

export const isPdbId = (s: string) => /^[0-9][A-Za-z0-9]{3}$/.test(s.trim());

const chainExpr = (ids: string[]) =>
  MS.struct.generator.atomGroups({ 'chain-test': MS.core.set.has([MS.set(...ids), MS.ammp('label_asym_id')]) });

const residuesExpr = (res: ResidueRef[]) =>
  MS.struct.generator.atomGroups({
    'residue-test': MS.core.logic.or(res.map((r) => MS.core.logic.and([
      MS.core.rel.eq([MS.ammp('label_asym_id'), r.chain]),
      MS.core.rel.eq([MS.ammp('auth_seq_id'), r.resSeq]),
    ]))),
  });

const cap = (sym: string) => (sym.length > 1 ? sym[0]!.toUpperCase() + sym.slice(1).toLowerCase() : sym.toUpperCase());

export class ComplexView {
  readonly summary: ComplexSummary;
  /** models in the entry (NMR ensembles have several; crystal structures usually one) and which one is shown (0-based) */
  modelCount = 1;
  modelIndex = 0;
  /** set for AlphaFold DB models: the B-factor column holds pLDDT, so confidence colouring is meaningful */
  predicted: { accession: string; description: string; gene: string; organism: string; version: number; globalPlddt: number; fractions: number[] } | null = null;
  private refs: string[] = [];

  private constructor(private plugin: PluginUIContext, private cell: StateObjectSelector, private structure: Structure, private dataRef: string, id: string) {
    this.summary = ComplexView.summarise(structure, id);
  }

  /** Load an entry from RCSB (BinaryCIF, ~100 KB-several MB). Replaces whatever the viewer shows. */
  static async load(plugin: PluginUIContext, rawId: string, modelIndex = 0): Promise<ComplexView> {
    const id = rawId.trim().toUpperCase();
    if (!isPdbId(id)) throw new PdbLoadError('invalid-id', `"${rawId}" is not a PDB ID. PDB IDs have 4 characters: a digit, then letters or digits (for example 5T35).`);
    const url = `https://models.rcsb.org/${id.toLowerCase()}.bcif`;
    // Probe first so "no such entry" and "offline" give different, useful messages.
    let probe: Response;
    try {
      probe = await fetch(url, { method: 'HEAD' });
    } catch {
      throw new PdbLoadError('network', 'Could not reach RCSB (rcsb.org). Check your internet connection and try again.');
    }
    if (probe.status === 404) throw new PdbLoadError('not-found', `RCSB has no entry called ${id}. Check the ID.`);
    if (!probe.ok) throw new PdbLoadError('network', `RCSB answered with an error (HTTP ${probe.status}). Try again in a moment.`);

    await plugin.clear();
    try {
      const data = await plugin.builders.data.download({ url, isBinary: true, label: id }, { state: { isGhost: true } });
      const traj = await plugin.builders.structure.parseTrajectory(data, 'mmcif');
      const frames = traj.data?.frameCount ?? 1;
      const index = Math.min(Math.max(0, Math.floor(modelIndex)), frames - 1);
      const model = await plugin.builders.structure.createModel(traj, { modelIndex: index });
      const structure = await plugin.builders.structure.createStructure(model);
      if (!structure.data) throw new Error('empty structure');
      const view = new ComplexView(plugin, structure, structure.data, data.ref, id);
      view.modelCount = frames;
      view.modelIndex = index;
      await view.paint({});
      view.focusAll();
      return view;
    } catch (e) {
      throw new PdbLoadError('parse', `${id} was found but could not be displayed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /**
   * Load a predicted model from the AlphaFold Database by UniProt accession. The file location comes from the
   * database's own API (so it follows new model versions); the structure itself is a normal mmCIF.
   */
  static async loadAlphaFold(plugin: PluginUIContext, accession: string): Promise<ComplexView> {
    let meta: Record<string, unknown>;
    try {
      const res = await fetch(`https://alphafold.ebi.ac.uk/api/prediction/${encodeURIComponent(accession)}`);
      if (res.status === 404) throw new PdbLoadError('not-found', `The AlphaFold Database has no model for ${accession}. Check the UniProt accession.`);
      if (!res.ok) throw new PdbLoadError('network', `The AlphaFold Database answered with an error (HTTP ${res.status}). Try again in a moment.`);
      const list = (await res.json()) as Record<string, unknown>[];
      if (!Array.isArray(list) || !list[0]) throw new PdbLoadError('not-found', `The AlphaFold Database has no model for ${accession}.`);
      meta = list[0];
    } catch (e) {
      if (e instanceof PdbLoadError) throw e;
      throw new PdbLoadError('network', 'Could not reach the AlphaFold Database (alphafold.ebi.ac.uk). Check your internet connection and try again.');
    }
    const url = String(meta.bcifUrl ?? meta.cifUrl ?? '');
    if (!/^https:\/\/alphafold\.ebi\.ac\.uk\/files\//.test(url)) throw new PdbLoadError('parse', `The AlphaFold Database gave no usable file for ${accession}.`);
    const id = String(meta.entryId ?? `AF-${accession}-F1`);
    await plugin.clear();
    try {
      const binary = /\.bcif(\?|$)/.test(url);
      const data = await plugin.builders.data.download({ url, isBinary: binary, label: id }, { state: { isGhost: true } });
      const traj = await plugin.builders.structure.parseTrajectory(data, 'mmcif');
      const model = await plugin.builders.structure.createModel(traj);
      const structure = await plugin.builders.structure.createStructure(model);
      if (!structure.data) throw new Error('empty structure');
      const view = new ComplexView(plugin, structure, structure.data, data.ref, id);
      view.predicted = {
        accession, description: String(meta.uniprotDescription ?? ''), gene: String(meta.gene ?? ''), organism: String(meta.organismScientificName ?? ''),
        version: Number(meta.latestVersion ?? 0), globalPlddt: Number(meta.globalMetricValue ?? NaN), fractions: view.confidenceFractions(),
      };
      await view.paint({ confidence: true });
      view.focusAll();
      return view;
    } catch (e) {
      throw new PdbLoadError('parse', `${id} was found but could not be displayed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  // ---------------------------------------------------------------- inventory
  private static summarise(structure: Structure, id: string): ComplexSummary {
    const loc = StructureElement.Location.create(structure);
    const chains = new Map<string, ChainInfo>();
    for (const unit of structure.units) {
      if (!Unit.isAtomic(unit)) continue;
      loc.unit = unit;
      for (let i = 0; i < unit.elements.length; i++) {
        loc.element = unit.elements[i]!;
        const asym = SP.chain.label_asym_id(loc);
        let c = chains.get(asym);
        if (!c) {
          const t = SP.entity.type(loc);
          c = {
            id: asym, authId: SP.chain.auth_asym_id(loc), entityId: SP.entity.id(loc),
            description: (SP.entity.pdbx_description(loc) ?? []).join(', '),
            kind: t === 'polymer' ? 'polymer' : t === 'water' ? 'water' : t === 'branched' ? 'branched' : t === 'non-polymer' ? 'ligand' : 'other',
            compId: SP.atom.label_comp_id(loc), heavyAtoms: 0,
          };
          chains.set(asym, c);
        }
        if (SP.atom.type_symbol(loc) !== 'H') c.heavyAtoms++;
      }
    }
    for (const c of chains.values()) if (c.kind === 'ligand' && c.heavyAtoms <= 1) c.kind = 'ion'; // single atoms: metal ions etc.
    const all = [...chains.values()];
    const model = structure.model;
    const title = MmcifFormat.is(model.sourceData) ? model.sourceData.data.db.struct.title.value(0) ?? '' : '';
    // Mol* shows the biological assembly by default; count what that left out of the deposited file
    const inFile = new Set<string>(); const lab = model.atomicHierarchy.chains.label_asym_id;
    for (let i = 0; i < lab.rowCount; i++) inFile.add(lab.value(i));
    return { id, title, chains: all, ligands: all.filter((c) => c.kind === 'ligand'), hiddenChains: Math.max(0, inFile.size - chains.size) };
  }

  /** heavy atoms of every polymer chain, for contact geometry */
  proteinAtoms(): AtomRec[] {
    const out: AtomRec[] = [];
    const loc = StructureElement.Location.create(this.structure);
    for (const unit of this.structure.units) {
      if (!Unit.isAtomic(unit)) continue;
      loc.unit = unit;
      for (let i = 0; i < unit.elements.length; i++) {
        loc.element = unit.elements[i]!;
        if (SP.entity.type(loc) !== 'polymer' || SP.atom.type_symbol(loc) === 'H') continue;
        out.push({ chain: SP.chain.label_asym_id(loc), resSeq: SP.residue.auth_seq_id(loc), comp: SP.atom.label_comp_id(loc), x: SP.atom.x(loc), y: SP.atom.y(loc), z: SP.atom.z(loc) });
      }
    }
    return out;
  }

  /**
   * A V2000 molfile for one ligand chain, straight from the loaded structure: coordinates, bond orders
   * (from the component dictionary when the file has it) and formal charges. RDKit atom i is the i-th atom
   * of the chain in file order; `toSource` records which Mol* atom that is. No coordinate matching needed.
   */
  ligandData(asymId: string): LigandData {
    const loc = StructureElement.Location.create(this.structure);
    const symbols: string[] = [], coords: [number, number, number][] = [], toSource: number[] = [], charges: number[] = [];
    const local = new Map<Unit, Map<number, number>>(); // unit -> (index in unit -> rdkit index)
    let comp = '';
    for (const unit of this.structure.units) {
      if (!Unit.isAtomic(unit)) continue;
      loc.unit = unit;
      for (let i = 0; i < unit.elements.length; i++) {
        loc.element = unit.elements[i]!;
        if (SP.chain.label_asym_id(loc) !== asymId) continue;
        comp ||= SP.atom.label_comp_id(loc);
        const m = local.get(unit) ?? local.set(unit, new Map()).get(unit)!;
        m.set(i, symbols.length);
        symbols.push(cap(SP.atom.type_symbol(loc)));
        coords.push([SP.atom.x(loc), SP.atom.y(loc), SP.atom.z(loc)]);
        toSource.push(SP.atom.sourceIndex(loc));
        charges.push(SP.atom.pdbx_formal_charge(loc) ?? 0);
      }
    }
    if (!symbols.length) throw new Error(`No atoms found for chain ${asymId}`);

    const bonds: [number, number, number][] = [];
    for (const [unit, m] of local) {
      if (!Unit.isAtomic(unit)) continue;
      const b = unit.bonds;
      for (const [a, ra] of m) {
        for (let k = b.offset[a]!; k < b.offset[a + 1]!; k++) {
          const rb = m.get(b.b[k]!);
          if (rb === undefined || rb <= ra) continue;
          bonds.push([ra, rb, Math.min(3, Math.max(1, b.edgeProps.order[k] ?? 1))]);
        }
      }
    }
    const p3 = (n: number) => String(n).padStart(3);
    const lines = ['', '  GiriBio', `from PDB ${this.summary.id} chain ${asymId} (${comp})`, `${p3(symbols.length)}${p3(bonds.length)}  0  0  1  0  0  0  0  0999 V2000`];
    symbols.forEach((s, i) => lines.push(`${coords[i]![0].toFixed(4).padStart(10)}${coords[i]![1].toFixed(4).padStart(10)}${coords[i]![2].toFixed(4).padStart(10)} ${s.padEnd(3)} 0  0  0  0  0  0  0  0  0  0  0  0`));
    for (const [a, b, o] of bonds) lines.push(`${p3(a + 1)}${p3(b + 1)}${p3(o)}  0`);
    const chg = charges.map((c, i) => [i + 1, c] as const).filter(([, c]) => c !== 0);
    for (let i = 0; i < chg.length; i += 8) {
      const part = chg.slice(i, i + 8);
      lines.push(`M  CHG${p3(part.length)}${part.map(([a, c]) => `${p3(a)}${p3(c)}`).join('')}`);
    }
    lines.push('M  END', '');
    return { asymId, compId: comp, molblock: lines.join('\n'), symbols, coords, toSource };
  }

  /** an atom link between RDKit's view of a ligand and its atoms inside this structure */
  link(toSource: number[]): MoleculeView {
    return new MoleculeView(this.plugin, this.structure, null, toSource);
  }

  // ---------------------------------------------------------------- display
  /** Rebuild the representations: proteins by role (or chain), the chosen ligand by part, other ligands plain. */
  async paint(opts: PaintOptions): Promise<void> {
    const b = this.plugin.builders.structure;
    if (this.refs.length) {
      const del = this.plugin.build();
      for (const r of this.refs) del.delete(r);
      await del.commit();
      this.refs = [];
    }
    const keep = <T extends { ref: string } | undefined>(c: T) => { if (c) this.refs.push(c.ref); return c; };
    const polymer = this.summary.chains.filter((c) => c.kind === 'polymer');
    // a faded ribbon lets the pocket show through; xray-like 'alpha' keeps the fold readable behind it
    const fade = opts.fadeProtein && opts.ligand ? { alpha: 0.3 } : {};

    // Polymer chains grouped by what colours them: an explicit per-chain colour, else their role, else "by chain".
    const groups = new Map<string, { ids: string[]; color: number | null }>();
    for (const c of polymer) {
      const custom = opts.chains?.[c.id];
      const role = opts.roles ? (opts.roles[c.id] ?? 'other') : undefined;
      const [key, color] = custom ? [custom.label, custom.color] : role ? [role, ROLE_COLORS[role]] : ['polymer', null];
      (groups.get(key) ?? groups.set(key, { ids: [], color }).get(key)!).ids.push(c.id);
    }
    if (opts.confidence) {
      const runs = bandRuns(this.residueConfidence());
      for (let k = 0; k < PLDDT_BANDS.length; k++) {
        const tests = [...runs[k]!].flatMap(([asym, rs]) => rs.map(([a, z]) => MS.core.logic.and([
          MS.core.rel.eq([MS.ammp('label_asym_id'), asym]),
          MS.core.rel.inRange([MS.ammp('label_seq_id'), a, z]),
        ])));
        if (!tests.length) continue;
        const comp = keep(await b.tryCreateComponentFromExpression(this.cell, MS.struct.generator.atomGroups({ 'residue-test': tests.length === 1 ? tests[0]! : MS.core.logic.or(tests) }), `confidence-${PLDDT_BANDS[k]!.id}`, { label: PLDDT_BANDS[k]!.label }));
        if (comp) await b.representation.addRepresentation(comp, { type: 'cartoon', typeParams: fade, color: 'uniform', colorParams: { value: Color(PLDDT_BANDS[k]!.color) } } as never);
      }
      groups.clear();
    }
    for (const [key, g] of groups) {
      const comp = keep(await b.tryCreateComponentFromExpression(this.cell, chainExpr(g.ids), `role-${key}`, { label: key === 'polymer' ? 'Polymer' : key }));
      if (!comp) continue;
      await b.representation.addRepresentation(comp, (g.color === null
        ? { type: 'cartoon', typeParams: fade, color: 'chain-id' }
        : { type: 'cartoon', typeParams: fade, color: 'uniform', colorParams: { value: Color(g.color) } }) as never);
    }

    const sel = opts.ligand?.asymId;
    const others = this.summary.ligands.filter((l) => l.id !== sel).map((l) => l.id);
    if (others.length) {
      const comp = keep(await b.tryCreateComponentFromExpression(this.cell, chainExpr(others), 'ligands', { label: 'Ligands' }));
      if (comp) await b.representation.addRepresentation(comp, { type: 'ball-and-stick', color: 'element-symbol' });
    }
    if (opts.ligand) {
      for (const p of opts.ligand.parts) {
        const atoms = p.atoms.flatMap((i) => (opts.ligand!.toSource[i] === undefined ? [] : [opts.ligand!.toSource[i]!]));
        if (!atoms.length) continue;
        const comp = keep(await b.tryCreateComponentFromExpression(this.cell, atomsExpr(atoms), `ligand-${p.label}`, { label: p.label }));
        if (comp) await b.representation.addRepresentation(comp, { type: 'ball-and-stick', color: 'uniform', colorParams: { value: Color(p.color) } });
      }
      if (!opts.ligand.parts.length) {
        const comp = keep(await b.tryCreateComponentFromExpression(this.cell, chainExpr([opts.ligand.asymId]), 'ligand', { label: 'Ligand' }));
        if (comp) await b.representation.addRepresentation(comp, {
          type: 'ball-and-stick', typeParams: { sizeFactor: 0.24 },
          color: 'element-symbol', colorParams: { carbonColor: { name: 'uniform', params: { value: Color(LIGAND_CARBON), saturation: 0, lightness: 0 } } },
        } as never);
      }
    }

    for (const side of ['poi', 'e3'] as const) {
      const res = opts.interface?.[side];
      if (!res?.length) continue;
      const comp = keep(await b.tryCreateComponentFromExpression(this.cell, residuesExpr(res), `interface-${side}`, { label: `${side} interface` }));
      if (comp) await b.representation.addRepresentation(comp, { type: 'ball-and-stick', color: 'uniform', colorParams: { value: Color(INTERFACE_COLORS[side]) }, sizeFactor: 0.25 } as never);
    }

    const source = this.atomTable().source;
    for (const x of opts.extras ?? []) {
      const atoms = x.atoms.map((i) => source[i]!).filter((s) => s !== undefined);
      if (!atoms.length) continue;
      const comp = keep(await b.tryCreateComponentFromExpression(this.cell, atomsExpr(atoms), `extra-${x.id}`, { label: x.label }));
      if (comp) await b.representation.addRepresentation(comp, (x.color === 'element'
        ? x.carbon !== undefined
          ? { type: x.type, color: 'element-symbol', colorParams: { carbonColor: { name: 'uniform', params: { value: Color(x.carbon), saturation: 0, lightness: 0 } } } }
          : { type: x.type, color: 'element-symbol' }
        : { type: x.type, color: 'uniform', colorParams: { value: Color(x.color) } }) as never);
    }
  }

  // ---------------------------------------------------------------- model confidence
  private confidenceCache?: ResidueConfidence[];

  /** pLDDT per polymer residue: the B-factor of its CA atom (the AlphaFold files store pLDDT there). */
  residueConfidence(): ResidueConfidence[] {
    if (this.confidenceCache) return this.confidenceCache;
    const out: ResidueConfidence[] = [];
    const loc = StructureElement.Location.create(this.structure);
    for (const unit of this.structure.units) {
      if (!Unit.isAtomic(unit)) continue;
      loc.unit = unit;
      for (let i = 0; i < unit.elements.length; i++) {
        loc.element = unit.elements[i]!;
        if (SP.entity.type(loc) !== 'polymer' || SP.atom.label_atom_id(loc) !== 'CA') continue;
        out.push({ asym: SP.chain.label_asym_id(loc), labelSeq: SP.residue.label_seq_id(loc), plddt: SP.atom.B_iso_or_equiv(loc) });
      }
    }
    return (this.confidenceCache = out);
  }

  /** fraction of residues per band (very high, confident, low, very low) */
  confidenceFractions(): number[] {
    return bandFractions(this.residueConfidence());
  }

  // ---------------------------------------------------------------- atom table and sequences
  private tableCache?: { table: AtomTable; source: number[]; entityKey: Map<string, number> };

  /** Every atom of the structure as plain arrays (what the selection engine runs on) plus each atom's Mol* source index. */
  atomTable(): { table: AtomTable; source: number[]; entityKey: Map<string, number> } {
    if (this.tableCache) return this.tableCache;
    const kindOf = new Map(this.summary.chains.map((c) => [c.id, c.kind]));
    const asym: string[] = [], chain: string[] = [], resSeq: number[] = [], ins: string[] = [], labelSeq: number[] = [], resName: string[] = [], atomName: string[] = [], element: string[] = [];
    const x: number[] = [], y: number[] = [], z: number[] = [], kind: AtomKind[] = [], polymer: ('protein' | 'nucleic' | '')[] = [], source: number[] = [];
    const entityKey = new Map<string, number>();
    const loc = StructureElement.Location.create(this.structure);
    for (const unit of this.structure.units) {
      if (!Unit.isAtomic(unit)) continue;
      loc.unit = unit;
      for (let i = 0; i < unit.elements.length; i++) {
        loc.element = unit.elements[i]!;
        const a = SP.chain.label_asym_id(loc);
        asym.push(a); chain.push(SP.chain.auth_asym_id(loc)); resSeq.push(SP.residue.auth_seq_id(loc)); ins.push(SP.residue.pdbx_PDB_ins_code(loc));
        labelSeq.push(SP.residue.label_seq_id(loc) || 0); resName.push(SP.atom.label_comp_id(loc)); atomName.push(SP.atom.label_atom_id(loc)); element.push(SP.atom.type_symbol(loc));
        x.push(SP.atom.x(loc)); y.push(SP.atom.y(loc)); z.push(SP.atom.z(loc)); source.push(SP.atom.sourceIndex(loc));
        const k = kindOf.get(a) ?? 'other';
        kind.push(k);
        polymer.push(k === 'polymer' ? (/nucleotide/i.test(SP.entity.subtype(loc)) ? 'nucleic' : 'protein') : '');
        if (k === 'polymer' && !entityKey.has(a)) entityKey.set(a, SP.entity.key(loc));
      }
    }
    const table: AtomTable = { n: asym.length, asym, chain, resSeq, ins, labelSeq, resName, atomName, element, x, y, z, kind, polymer };
    return (this.tableCache = { table, source, entityKey });
  }

  /** The full entity sequence of every polymer chain: what antibody numbering is computed on. */
  polymerSequences(): PolymerSequence[] {
    const { entityKey, table } = this.atomTable();
    void table;
    const out: PolymerSequence[] = [];
    for (const c of this.summary.chains) {
      if (c.kind !== 'polymer') continue;
      const key = entityKey.get(c.id);
      const seq = key === undefined ? undefined : this.structure.model.sequence.byEntityKey[key]?.sequence;
      if (!seq) continue;
      out.push({ asym: c.id, authId: c.authId, entityId: c.entityId, description: c.description, kind: seq.kind === 'protein' ? 'protein' : 'nucleic', sequence: Sequence.getSequenceString(seq) });
    }
    return out;
  }

  /** A selection/highlight/hover view over atom-table indices (table index i is the i-th atom of atomTable()). */
  selectionView(): MoleculeView {
    return new MoleculeView(this.plugin, this.structure, null, this.atomTable().source);
  }

  // ---------------------------------------------------------------- interaction lines and residue labels
  private overlayRefs: string[] = [];

  private lociOf(tableAtoms: number[]) {
    const { source } = this.atomTable();
    const src = tableAtoms.map((i) => source[i]).filter((v): v is number => v !== undefined);
    return StructureSelection.toLociWithSourceUnits(Script.getStructureSelection(atomsExpr(src), this.structure));
  }

  /** Updates run one after another: two at once would each add their lines on top of the other's. */
  private overlayQueue: Promise<unknown> = Promise.resolve();
  private queued<T>(job: () => Promise<T>): Promise<T> {
    const run = this.overlayQueue.then(job, job);
    this.overlayQueue = run.catch(() => undefined);
    return run;
  }

  /** Remove what showInteractions drew. */
  clearInteractions(): Promise<void> { return this.queued(() => this.clearNow()); }

  private async clearNow() {
    this.labelOverlay?.clear();
    if (!this.overlayRefs.length) return;
    const refs = this.overlayRefs;
    this.overlayRefs = [];
    const b = this.plugin.build();
    for (const r of refs) { if (this.plugin.state.data.cells.has(r)) b.delete(r); }
    await b.commit();
  }

  private labelOverlay?: LabelOverlay;
  private centroid(tableAtoms: number[]): [number, number, number] | null {
    const t = this.atomTable().table;
    const ok = tableAtoms.filter((i) => i >= 0 && i < t.n);
    if (!ok.length) return null;
    let x = 0, y = 0, z = 0;
    for (const i of ok) { x += t.x[i]!; y += t.y[i]!; z += t.z[i]!; }
    return [x / ok.length, y / ok.length, z / ok.length];
  }

  /**
   * Draw a dashed line per interaction (Mol* measurement shapes, so they follow the structure) and, as HTML over the canvas,
   * the residue names and distances at a fixed readable size, never overlapping each other. Replaces what was drawn before.
   */
  showInteractions(lines: InteractionLine[], labels: AtomLabel[]): Promise<void> { return this.queued(() => this.showNow(lines, labels)); }

  private async showNow(lines: InteractionLine[], labels: AtomLabel[]) {
    await this.clearNow();
    const m = this.plugin.managers.structure.measurement;
    const overlay: OverlayLabel[] = [];
    for (const l of labels) {
      const c = this.centroid(l.atoms);
      if (c) overlay.push({ pos: c, text: l.text, kind: 'residue' });
    }
    for (const l of lines) {
      const a = this.lociOf(l.a), b = this.lociOf(l.b);
      if (!a.elements.length || !b.elements.length) continue;
      const r = await m.addDistance(a, b, {
        selectionTags: 'vizu-interaction', reprTags: 'vizu-interaction',
        visualParams: { visuals: ['lines'], linesColor: Color(l.color), linesSize: 0.12, dashLength: 0.18 } as never,
      });
      if (r) this.overlayRefs.push(r.selection.ref);
      const ca = this.centroid(l.a), cb = this.centroid(l.b);
      if (ca && cb && l.text) overlay.push({ pos: [(ca[0] + cb[0]) / 2, (ca[1] + cb[1]) / 2, (ca[2] + cb[2]) / 2], text: l.text, kind: 'distance', color: `#${l.color.toString(16).padStart(6, '0')}` });
    }
    this.labelOverlay ??= new LabelOverlay(this.plugin);
    this.labelOverlay.set(overlay);
  }

  /**
   * Fly to a ligand's pocket: look from outside the protein into it (from the ligand towards the protein atoms around it), with
   * the ligand's long axis across the screen, and back off far enough to see the ligand and the residues it touches.
   */
  focusPocket(ligandAtoms: number[], aroundAtoms: number[], durationMs = 600) {
    const c3d = this.plugin.canvas3d;
    const t = this.atomTable().table;
    const lig = ligandAtoms.filter((i) => i >= 0 && i < t.n);
    if (!c3d || !lig.length) return;
    const p = (i: number) => Vec3.create(t.x[i]!, t.y[i]!, t.z[i]!);
    const target = Vec3.create(...this.centroid(lig)!);
    // the protein close to the ligand: its centre is "inside"; the camera looks from the other side
    const near: number[] = [];
    for (let i = 0; i < t.n; i++) {
      if (t.kind[i] !== 'polymer') continue;
      const d = Vec3.distance(p(i), target);
      if (d < 12) near.push(i);
    }
    const dir = Vec3();
    if (near.length) Vec3.sub(dir, Vec3.create(...this.centroid(near)!), target);
    if (Vec3.magnitude(dir) < 0.5) Vec3.set(dir, 0, 0, -1);
    Vec3.normalize(dir, dir);
    // the ligand's long axis (its two most distant atoms), made perpendicular to the view, lies across the screen
    let a = lig[0]!, bb = lig[0]!, best = -1;
    for (const i of lig) for (const j of lig) { const d = Vec3.squaredDistance(p(i), p(j)); if (d > best) { best = d; a = i; bb = j; } }
    const long = Vec3.sub(Vec3(), p(bb), p(a));
    const up = Vec3.cross(Vec3(), dir, long);
    if (Vec3.magnitude(up) < 1e-3) Vec3.set(up, 0, 1, 0);
    Vec3.normalize(up, up);
    // radius: the ligand and the atoms it touches, with a margin
    let radius = 0;
    for (const i of [...lig, ...aroundAtoms.filter((k) => k >= 0 && k < t.n)]) radius = Math.max(radius, Vec3.distance(p(i), target));
    const snap = c3d.camera.getInvariantFocus(target, radius + 2.5, up, dir);
    this.plugin.managers.camera.setSnapshot(snap, durationMs);
  }

  /** camera state, for scenes */
  getCamera() {
    const s = this.plugin.canvas3d?.camera.getSnapshot();
    return s ? { position: [...s.position] as [number, number, number], target: [...s.target] as [number, number, number], up: [...s.up] as [number, number, number] } : null;
  }

  setCamera(c: { position: [number, number, number]; target: [number, number, number]; up: [number, number, number] }, durationMs = 0) {
    const cur = this.plugin.canvas3d?.camera.getSnapshot();
    if (!cur) return;
    this.plugin.managers.camera.setSnapshot({ ...cur, position: c.position as never, target: c.target as never, up: c.up as never }, durationMs);
  }


  focusAll() {
    this.plugin.managers.camera.focusLoci(StructureElement.Loci.all(this.structure));
  }

  /** bring a ligand (with its surroundings) into view */
  focusLigand(asymId: string) {
    this.link(this.ligandData(asymId).toSource).focus();
  }

  async dispose() {
    await this.plugin.build().delete(this.dataRef).commit();
    this.refs = [];
  }
}
