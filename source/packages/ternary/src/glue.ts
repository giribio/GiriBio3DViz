/**
 * Molecular glues: one small molecule touching two different proteins that also touch each other.
 * There is no warhead / linker / E3 ligand to split here, so roles come only from how much of the ligand each chain
 * touches. Pure geometry, like the ternary analysis next to it.
 */
import { Grid, key, type AtomRec, type ChainMeta, type Options, type ResidueRef } from './index';

export interface GlueResult {
  /** glue: two different proteins both touch the ligand; binary: only one does; none: no protein does */
  status: 'glue' | 'binary' | 'none';
  /** the chain with the most ligand contacts: the protein the small molecule sits in */
  binder?: string;
  /** the second protein touching the ligand (a different molecule, not a symmetry copy of the binder) */
  partner?: string;
  chains: { id: string; description: string; ligandContacts: number }[];
  /** residues in direct protein-protein contact (heavy atoms within the contact distance), per side */
  interface: { binder: ResidueRef[]; partner: ResidueRef[]; atomPairs: number };
  /** residues touching the ligand, per side */
  ligandResidues: { binder: ResidueRef[]; partner: ResidueRef[] };
  /** interface residues that also touch the ligand: the part of the interface the small molecule sits in */
  ligandAdjacentInterface: { binder: ResidueRef[]; partner: ResidueRef[] };
  notes: string[];
}

export function assignGlueRoles(protein: AtomRec[], ligand: { x: number; y: number; z: number }[], chains: ChainMeta[], opts: Options = {}): GlueResult {
  const R = opts.contactDistance ?? 4.5;
  const minLig = opts.minLigandContacts ?? 8;
  const desc = new Map(chains.map((c) => [c.id, c.description]));
  const notes: string[] = [];
  const grid = new Grid(protein, R);

  const pairs = new Map<string, number>();
  const ligRes = new Map<string, Map<string, ResidueRef>>(); // chain -> residues touching the ligand
  for (const l of ligand) {
    grid.near(l.x, l.y, l.z, R, (i) => {
      const a = protein[i]!;
      pairs.set(a.chain, (pairs.get(a.chain) ?? 0) + 1);
      const m = ligRes.get(a.chain) ?? ligRes.set(a.chain, new Map()).get(a.chain)!;
      m.set(key(a), { chain: a.chain, resSeq: a.resSeq, comp: a.comp });
    });
  }
  const ranked = [...pairs].filter(([, n]) => n >= minLig).sort((a, b) => b[1] - a[1]);
  const binder = ranked[0]?.[0];

  // contacts between the binder and every other chain (to pick the right partner when the file holds several copies)
  const toBinder = new Map<string, number>();
  if (binder) {
    const bIdx = protein.map((a, i) => (a.chain === binder ? i : -1)).filter((i) => i >= 0);
    const bGrid = new Grid(bIdx.map((i) => protein[i]!), R);
    for (const a of protein) {
      if (a.chain === binder) continue;
      bGrid.near(a.x, a.y, a.z, R, () => toBinder.set(a.chain, (toBinder.get(a.chain) ?? 0) + 1));
    }
  }
  // a symmetry copy of the binder (same molecule) is not a partner
  const candidates = ranked.slice(1).filter(([c]) => !desc.get(c) || desc.get(c) !== desc.get(binder!));
  candidates.sort((a, b) => (toBinder.get(b[0]) ?? 0) - (toBinder.get(a[0]) ?? 0) || b[1] - a[1]);
  const partner = candidates[0]?.[0];
  if (candidates.length > 1) notes.push(`${candidates.length} chains of other molecules touch the ligand; the one in closest contact with the binder was chosen.`);

  const iface = { binder: new Map<string, ResidueRef>(), partner: new Map<string, ResidueRef>(), atomPairs: 0 };
  if (binder && partner) {
    const bIdx = protein.map((a, i) => (a.chain === binder ? i : -1)).filter((i) => i >= 0);
    const bGrid = new Grid(bIdx.map((i) => protein[i]!), R);
    for (const a of protein) {
      if (a.chain !== partner) continue;
      bGrid.near(a.x, a.y, a.z, R, (k) => {
        const b = protein[bIdx[k]!]!;
        iface.atomPairs++;
        iface.partner.set(key(a), { chain: a.chain, resSeq: a.resSeq, comp: a.comp });
        iface.binder.set(key(b), { chain: b.chain, resSeq: b.resSeq, comp: b.comp });
      });
    }
    if (iface.atomPairs === 0) notes.push('The ligand touches both proteins, but the two proteins do not touch each other in this structure.');
  }

  const sortRes = (m: Map<string, ResidueRef> | undefined) => [...(m?.values() ?? [])].sort((a, b) => a.resSeq - b.resSeq);
  const adjacent = (side: Map<string, ResidueRef>, chain: string | undefined) =>
    chain ? [...side].filter(([k]) => ligRes.get(chain)?.has(k)).map(([, v]) => v).sort((a, b) => a.resSeq - b.resSeq) : [];
  const status: GlueResult['status'] = binder && partner ? 'glue' : binder ? 'binary' : 'none';
  if (status === 'binary') notes.push('Only one protein touches the ligand: this is a binder, not a glue, in this structure.');
  if (status === 'none') notes.push(`No protein chain has at least ${minLig} heavy-atom contacts within ${R} Å of the ligand.`);
  if (status === 'glue') notes.push('Without an apo reference structure it cannot be said which contacts the ligand induced; the interface is reported as observed.');

  return {
    status,
    ...(binder ? { binder } : {}), ...(partner ? { partner } : {}),
    chains: ranked.map(([id, n]) => ({ id, description: desc.get(id) ?? '', ligandContacts: n })),
    interface: { binder: sortRes(iface.binder), partner: sortRes(iface.partner), atomPairs: iface.atomPairs },
    ligandResidues: { binder: sortRes(binder ? ligRes.get(binder) : undefined), partner: sortRes(partner ? ligRes.get(partner) : undefined) },
    ligandAdjacentInterface: { binder: adjacent(iface.binder, binder), partner: adjacent(iface.partner, partner) },
    notes,
  };
}
