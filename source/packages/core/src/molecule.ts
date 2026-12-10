// Mol*-side of the 2D<->3D molecule link. Part of @vizu/core, the only package allowed to import molstar.
import type { PluginUIContext } from 'molstar/lib/mol-plugin-ui/context';
import { StructureElement, StructureProperties, type Structure } from 'molstar/lib/mol-model/structure';
import { StructureSelection } from 'molstar/lib/mol-model/structure/query';
import { MolScriptBuilder as MS } from 'molstar/lib/mol-script/language/builder';
import { Script } from 'molstar/lib/mol-script/script';
import { Color } from 'molstar/lib/mol-util/color';

export interface MoleculePart {
  label: string;
  /** atom indices in file order (RDKit index == Mol* source index, because both read the same molfile) */
  atoms: number[];
  /** 0xRRGGBB */
  color: number;
}

export interface MoleculeLinkCheck {
  ok: boolean;
  /** atoms Mol* loaded */
  count: number;
  /** indices whose element differs between RDKit and Mol*, or are missing */
  mismatches: number[];
}

export const atomsExpr = (atoms: number[]) =>
  MS.struct.generator.atomGroups({ 'atom-test': MS.core.set.has([MS.set(...atoms), MS.struct.atomProperty.core.sourceIndex()]) });

/**
 * A molfile/SDF shown as its own structure in Mol*. Atom identity: Mol* parses the molfile in file
 * order and keeps every atom (hydrogens included), so source index i is RDKit atom i. `check()` proves
 * that with an element-by-element comparison instead of assuming it.
 */
export class MoleculeView {
  private highlighted: number[] = [];
  private selected: number[] = [];
  private hoverSub?: { unsubscribe(): void };
  private fromSource = new Map<number, number>();

  /**
   * `toSource` (optional): RDKit atom index -> Mol* source index, for a ligand that lives inside a larger
   * structure (a PDB complex). Without it, atom i is atom i (a molfile loaded on its own).
   * `dataRef` null: this view does not own the structure, so dispose() only clears highlight/selection.
   */
  constructor(private plugin: PluginUIContext, private structure: Structure, private dataRef: string | null, private toSource?: number[]) {
    toSource?.forEach((s, i) => this.fromSource.set(s, i));
  }

  private src(atoms: number[]): number[] {
    return this.toSource ? atoms.flatMap((i) => (this.toSource![i] === undefined ? [] : [this.toSource![i]!])) : atoms;
  }

  /** element symbol by source index, as Mol* sees it */
  private symbols(): (string | undefined)[] {
    const out: (string | undefined)[] = [];
    const loc = StructureElement.Location.create(this.structure);
    for (const unit of this.structure.units) {
      loc.unit = unit;
      for (let i = 0; i < unit.elements.length; i++) {
        loc.element = unit.elements[i]!;
        out[StructureProperties.atom.sourceIndex(loc)] = StructureProperties.atom.type_symbol(loc);
      }
    }
    return out;
  }

  /** Verify RDKit atom i == Mol* atom i for every atom (case-insensitive element symbols). */
  check(rdkitSymbols: string[]): MoleculeLinkCheck {
    const mol = this.symbols();
    const mismatches: number[] = [];
    if (this.toSource) {
      // mapped ligand: every RDKit atom must point at a distinct Mol* atom of the same element
      const used = new Set<number>();
      rdkitSymbols.forEach((sym, i) => {
        const s = this.toSource![i];
        if (s === undefined || used.has(s) || (mol[s] ?? '').toUpperCase() !== sym.toUpperCase()) mismatches.push(i);
        if (s !== undefined) used.add(s);
      });
      const ok = mismatches.length === 0 && this.toSource.length === rdkitSymbols.length;
      return { ok, count: this.toSource.length, mismatches };
    }
    const n = Math.max(mol.length, rdkitSymbols.length);
    for (let i = 0; i < n; i++) if ((mol[i] ?? '').toUpperCase() !== (rdkitSymbols[i] ?? '').toUpperCase()) mismatches.push(i);
    return { ok: mismatches.length === 0 && mol.length === rdkitSymbols.length, count: mol.length, mismatches };
  }

  private loci(atoms: number[]) {
    return StructureSelection.toLociWithSourceUnits(Script.getStructureSelection(atomsExpr(this.src(atoms)), this.structure));
  }

  /** transient hover highlight; null clears */
  highlight(atoms: number[] | null) {
    const im = this.plugin.managers.interactivity.lociHighlights;
    this.highlighted = atoms ?? [];
    if (!atoms?.length) im.clearHighlights();
    // applyGranularity=false: Mol* otherwise widens a loci to the whole residue, and a ligand is ONE residue
    else im.highlightOnly({ loci: this.loci(atoms) }, false);
  }

  /** persistent selection (Mol*'s selection colour); null/[] clears */
  select(atoms: number[] | null) {
    this.selected = atoms ?? [];
    const sel = this.plugin.managers.structure.selection;
    if (!atoms?.length) sel.clear();
    else sel.fromLoci('set', this.loci(atoms), false); // false: keep atom-level precision (see highlight())
  }

  focus(atoms?: number[]) {
    const all = this.toSource ? this.toSource.map((_, i) => i) : undefined; // a mapped ligand: focus the ligand, not the whole complex
    const loci = atoms?.length ? this.loci(atoms) : all ? this.loci(all) : StructureElement.Loci.all(this.structure);
    this.plugin.managers.camera.focusLoci(loci);
  }

  /** what is currently highlighted / selected (source indices); used by tests and the UI */
  state() {
    return {
      highlighted: [...this.highlighted],
      selected: [...this.selected],
      /** atoms Mol* itself reports as selected (read back from its selection manager, not our bookkeeping) */
      molstarSelectedCount: this.plugin.managers.structure.selection.stats.elementCount,
    };
  }

  /** Subscribe to 3D hover; the callback gets the hovered atom's source index, or null. */
  onHover(cb: (atom: number | null) => void): () => void {
    this.hoverSub?.unsubscribe();
    this.hoverSub = this.plugin.behaviors.interaction.hover.subscribe((e) => {
      const l = e.current.loci;
      if (StructureElement.Loci.is(l) && l.structure.root === this.structure.root && l.elements.length) {
        const loc = StructureElement.Loci.getFirstLocation(l);
        const s = loc ? StructureProperties.atom.sourceIndex(loc) : null;
        // a mapped ligand only reports its own atoms; hovering protein atoms is "nothing" for the 2D view
        cb(s === null ? null : this.toSource ? this.fromSource.get(s) ?? null : s);
      } else cb(null);
    });
    return () => this.hoverSub?.unsubscribe();
  }

  /** Emit a hover event for an atom as if the pointer were over it (for automated tests). */
  emitHover(atom: number | null) {
    const loci = atom === null ? { kind: 'empty-loci' as const } : this.loci([atom]);
    (this.plugin.behaviors.interaction.hover as unknown as { next(v: unknown): void }).next({
      current: { loci }, buttons: 0, button: 0, modifiers: { alt: false, shift: false, control: false, meta: false },
    });
  }

  async dispose() {
    this.hoverSub?.unsubscribe();
    this.plugin.managers.interactivity.lociHighlights.clearHighlights();
    this.plugin.managers.structure.selection.clear();
    if (this.dataRef) await this.plugin.build().delete(this.dataRef).commit();
  }
}

/** Replace the scene with this molfile, one ball-and-stick component per part (or element colours if no parts). */
export async function showMolecule(plugin: PluginUIContext, molfile: string, parts: MoleculePart[], label: string): Promise<MoleculeView> {
  await plugin.clear();
  const data = await plugin.builders.data.rawData({ data: molfile, label });
  const traj = await plugin.builders.structure.parseTrajectory(data, 'mol');
  const model = await plugin.builders.structure.createModel(traj);
  const structure = await plugin.builders.structure.createStructure(model);
  if (!structure.data) throw new Error('Mol* could not build a structure from this molfile');

  if (parts.length) {
    for (const p of parts) {
      if (!p.atoms.length) continue;
      const comp = await plugin.builders.structure.tryCreateComponentFromExpression(structure, atomsExpr(p.atoms), `part-${p.label}`, { label: p.label });
      if (comp) {
        await plugin.builders.structure.representation.addRepresentation(comp, {
          type: 'ball-and-stick', color: 'uniform', colorParams: { value: Color(p.color) },
        });
      }
    }
  } else {
    const all = await plugin.builders.structure.tryCreateComponentStatic(structure, 'all', { label });
    if (all) await plugin.builders.structure.representation.addRepresentation(all, { type: 'ball-and-stick', color: 'element-symbol' });
  }
  const view = new MoleculeView(plugin, structure.data, data.ref);
  view.focus();
  return view;
}
