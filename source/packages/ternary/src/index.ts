/**
 * Ternary-complex role assignment: given a degrader (PROTAC) pose and the protein atoms around it,
 * decide which chain is the target (POI), which chain is the E3 ligase, which chains belong to the
 * E3 complex (e.g. ElonginB/C with VHL), and what the POI-E3 interface looks like.
 *
 * Pure geometry, no Mol* and no RDKit. Roles come from CONTACTS, not from names: the chain touching
 * the warhead is the POI, the chain touching the E3 ligand is the E3 ligase. A protein is never
 * "recognised" as VHL or BRD4 here; descriptions are only passed through for display.
 */

export type PartRole = 'e3-ligand' | 'e3-cap' | 'linker' | 'warhead';

export interface AtomRec { chain: string; resSeq: number; comp: string; x: number; y: number; z: number }
export interface LigandAtom { x: number; y: number; z: number; role: PartRole }
export interface ChainMeta { id: string; description: string }

export interface Options {
  /** heavy-atom distance counted as a contact, in Angstrom (default 4.5) */
  contactDistance?: number;
  /** minimum atom-pair contacts between a ligand part and a chain to call it that role (default 8) */
  minLigandContacts?: number;
  /** minimum atom-pair contacts between two chains to call them one complex (default 30) */
  minChainContacts?: number;
}

export interface ResidueRef { chain: string; resSeq: number; comp: string }
export type ChainRole = 'poi' | 'e3' | 'e3-partner' | 'other';

export interface ChainAssignment {
  id: string;
  role: ChainRole;
  description: string;
  /** atom-pair contacts with each ligand part */
  contacts: Partial<Record<PartRole, number>>;
}

export interface TernaryResult {
  /** ternary: POI and E3 both found; binary: only one protein touches the degrader; none: no protein contact */
  status: 'ternary' | 'binary' | 'none';
  chains: ChainAssignment[];
  poi?: string;
  e3?: string;
  e3Partners: string[];
  /** residues on each side of the POI-E3 interface (heavy atoms within the contact distance) */
  interface: { poi: ResidueRef[]; e3: ResidueRef[]; atomPairs: number };
  /** residues of each chain in contact with the degrader, by part */
  ligandResidues: Partial<Record<PartRole, ResidueRef[]>>;
  notes: string[];
}

export const key = (a: { chain: string; resSeq: number }) => `${a.chain}\u0000${a.resSeq}`;

/** Uniform grid for fixed-radius neighbour queries. */
export class Grid {
  private cells = new Map<string, number[]>();
  constructor(private pts: { x: number; y: number; z: number }[], private cell: number) {
    pts.forEach((p, i) => {
      const k = this.k(Math.floor(p.x / cell), Math.floor(p.y / cell), Math.floor(p.z / cell));
      (this.cells.get(k) ?? this.cells.set(k, []).get(k)!).push(i);
    });
  }
  private k = (a: number, b: number, c: number) => `${a},${b},${c}`;
  near(x: number, y: number, z: number, r: number, cb: (i: number) => void) {
    const c = this.cell, r2 = r * r;
    const [cx, cy, cz] = [Math.floor(x / c), Math.floor(y / c), Math.floor(z / c)];
    const n = Math.ceil(r / c);
    for (let i = cx - n; i <= cx + n; i++) for (let j = cy - n; j <= cy + n; j++) for (let l = cz - n; l <= cz + n; l++) {
      const cell = this.cells.get(this.k(i, j, l));
      if (!cell) continue;
      for (const idx of cell) {
        const p = this.pts[idx]!;
        const dx = p.x - x, dy = p.y - y, dz = p.z - z;
        if (dx * dx + dy * dy + dz * dz <= r2) cb(idx);
      }
    }
  }
}

const argmax = (m: Map<string, number>, exclude: Set<string>, min: number): string | undefined => {
  let best: string | undefined, bv = min - 1;
  for (const [k, v] of m) if (!exclude.has(k) && v > bv) { best = k; bv = v; }
  return best;
};

export function assignTernaryRoles(protein: AtomRec[], ligand: LigandAtom[], chains: ChainMeta[], opts: Options = {}): TernaryResult {
  const R = opts.contactDistance ?? 4.5;
  const minLig = opts.minLigandContacts ?? 8;
  const minChain = opts.minChainContacts ?? 30;
  const notes: string[] = [];
  const desc = new Map(chains.map((c) => [c.id, c.description]));
  const grid = new Grid(protein, R);

  // ---- ligand-part contacts per chain ----
  const count = new Map<string, Map<PartRole, number>>(); // chain -> role -> atom pairs
  const resByRole = new Map<PartRole, Map<string, ResidueRef>>();
  for (const l of ligand) {
    grid.near(l.x, l.y, l.z, R, (i) => {
      const a = protein[i]!;
      const per = count.get(a.chain) ?? count.set(a.chain, new Map()).get(a.chain)!;
      per.set(l.role, (per.get(l.role) ?? 0) + 1);
      const rr = resByRole.get(l.role) ?? resByRole.set(l.role, new Map()).get(l.role)!;
      rr.set(key(a), { chain: a.chain, resSeq: a.resSeq, comp: a.comp });
    });
  }
  const of = (role: PartRole) => new Map([...count].map(([c, m]) => [c, m.get(role) ?? 0] as [string, number]));

  const poi = argmax(of('warhead'), new Set(), minLig);
  const e3 = argmax(of('e3-ligand'), new Set(poi ? [poi] : []), minLig);

  // ---- which chains form the E3 complex: contact-connected to the E3 chain, never through the POI ----
  const partners: string[] = [];
  if (e3) {
    // chain-chain contacts
    const pair = new Map<string, number>();
    for (let i = 0; i < protein.length; i++) {
      const a = protein[i]!;
      grid.near(a.x, a.y, a.z, R, (j) => {
        const b = protein[j]!;
        if (a.chain < b.chain) pair.set(`${a.chain}|${b.chain}`, (pair.get(`${a.chain}|${b.chain}`) ?? 0) + 1);
      });
    }
    /** chains touching `c` strongly enough, strongest contact first */
    const links = (c: string) => [...pair].flatMap(([k, v]) => {
      if (v < minChain) return [] as [string, number][];
      const [x, y] = k.split('|') as [string, string];
      return x === c ? [[y, v] as [string, number]] : y === c ? [[x, v] as [string, number]] : [];
    }).sort((a, b) => b[1] - a[1]).map(([n]) => n);
    const included = [e3, ...(poi ? [poi] : [])];
    // A chain that is the SAME MOLECULE as one already in the complex is a symmetry/crystal copy
    // (e.g. VHL of copy 1 touches VHL of copy 2), not a partner. Found on PDB 5T35.
    const sameMolecule = (c: string) => { const d = desc.get(c); return !!d && included.some((i) => desc.get(i) === d); };
    const seen = new Set(included);
    const queue = [e3];
    let copies = 0;
    while (queue.length) {
      for (const n of links(queue.shift()!)) {
        if (seen.has(n)) continue;
        seen.add(n);
        if (sameMolecule(n)) { copies++; continue; }
        partners.push(n); included.push(n); queue.push(n);
      }
    }
    if (copies) notes.push(`${copies} touching chain(s) are further copies of a molecule already in the complex (crystal packing) and were not added.`);
  }

  // ---- POI-E3 interface ----
  const iface = { poi: new Map<string, ResidueRef>(), e3: new Map<string, ResidueRef>(), atomPairs: 0 };
  if (poi && e3) {
    const e3Idx = protein.map((a, i) => (a.chain === e3 ? i : -1)).filter((i) => i >= 0);
    const e3Grid = new Grid(e3Idx.map((i) => protein[i]!), R);
    for (const a of protein) {
      if (a.chain !== poi) continue;
      e3Grid.near(a.x, a.y, a.z, R, (k) => {
        const b = protein[e3Idx[k]!]!;
        iface.atomPairs++;
        iface.poi.set(key(a), { chain: a.chain, resSeq: a.resSeq, comp: a.comp });
        iface.e3.set(key(b), { chain: b.chain, resSeq: b.resSeq, comp: b.comp });
      });
    }
    if (iface.atomPairs === 0) notes.push('The degrader touches both proteins, but the two proteins do not touch each other in this structure.');
  }

  // ---- assemble ----
  const known = new Set<string>([...count.keys(), ...chains.map((c) => c.id), ...protein.map((a) => a.chain)]);
  const role = (c: string): ChainRole => (c === poi ? 'poi' : c === e3 ? 'e3' : partners.includes(c) ? 'e3-partner' : 'other');
  const chainsOut: ChainAssignment[] = [...known].sort().map((id) => ({
    id, role: role(id), description: desc.get(id) ?? '',
    contacts: Object.fromEntries([...(count.get(id) ?? [])]) as Partial<Record<PartRole, number>>,
  }));

  const status: TernaryResult['status'] = poi && e3 ? 'ternary' : poi || e3 ? 'binary' : 'none';
  if (status === 'none') notes.push('No protein chain has enough contacts with the degrader (need at least ' + minLig + ' heavy-atom pairs within ' + R + ' Å).');
  if (status === 'binary') notes.push(poi ? 'Only the warhead touches a protein; no E3 ligase is in contact with the E3 ligand.' : 'Only the E3 ligand touches a protein; no target protein is in contact with the warhead.');

  const sortRes = (m: Map<string, ResidueRef>) => [...m.values()].sort((a, b) => a.chain.localeCompare(b.chain) || a.resSeq - b.resSeq);
  const ligandResidues: TernaryResult['ligandResidues'] = {};
  for (const [r, m] of resByRole) ligandResidues[r] = sortRes(m);

  return {
    status, chains: chainsOut,
    ...(poi ? { poi } : {}), ...(e3 ? { e3 } : {}),
    e3Partners: partners,
    interface: { poi: sortRes(iface.poi), e3: sortRes(iface.e3), atomPairs: iface.atomPairs },
    ligandResidues, notes,
  };
}
export * from './glue';
