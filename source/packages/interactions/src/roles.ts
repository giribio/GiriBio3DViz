/**
 * What each atom of a ligand can do in an interaction, read from its chemistry (no coordinates):
 * hydrogen-bond donor / acceptor, and the charged groups present at about pH 7.
 *
 * Rules, in the spirit of common contact tools (PLIP, Arpeggio); simplified and not tuned to any data set:
 *  - donor:    N or O carrying at least one hydrogen (implicit, or an explicit H atom in the list).
 *  - acceptor: any O except an aromatic ring O; an N that has no hydrogen and is aromatic (pyridine type), double or triple
 *              bonded (imine, nitrile), or a plain amine (all single bonds, no aromatic or carbonyl neighbour). Amide,
 *              aniline-type and charged N are not acceptors.
 *  - negative: both O of a carboxylic acid or carboxylate, of a sulfonate / sulfate and of a phosphate / phosphonate.
 *  - positive: N with a formal +1 charge (not nitro, not N-oxide), the three N of a guanidine, the two N of an amidine, and an
 *              aliphatic amine whose neighbours are all sp3 carbons (these are protonated at pH 7).
 *  - halogen:  Cl, Br, I bonded to one atom, which is the one the halogen bond points along.
 */

export interface RoleAtom { symbol: string; charge: number; implicitHs: number; aromatic: boolean }
export interface RoleBond { a: number; b: number; order: number; aromatic?: boolean }

export interface AtomRole {
  donor: boolean;
  acceptor: boolean;
  /** -1, 0 or +1: the charge of the group this atom belongs to at about pH 7 */
  charge: -1 | 0 | 1;
  /** the atom a halogen is bonded to (halogens only) */
  halogenOf?: number;
  /** bonded atom indices */
  neighbors: number[];
}

export function ligandRoles(atoms: RoleAtom[], bonds: RoleBond[]): AtomRole[] {
  const n = atoms.length;
  const nbr: { j: number; order: number; aromatic: boolean }[][] = Array.from({ length: n }, () => []);
  for (const b of bonds) {
    if (b.a >= n || b.b >= n) continue;
    const ar = b.aromatic ?? b.order === 1.5;
    nbr[b.a]!.push({ j: b.b, order: b.order, aromatic: ar });
    nbr[b.b]!.push({ j: b.a, order: b.order, aromatic: ar });
  }
  const sym = (i: number) => atoms[i]!.symbol;
  const hCount = (i: number) => atoms[i]!.implicitHs + nbr[i]!.filter((x) => sym(x.j) === 'H').length;
  const heavy = (i: number) => nbr[i]!.filter((x) => sym(x.j) !== 'H');
  const hasDouble = (i: number) => nbr[i]!.some((x) => x.order >= 2 && x.order !== 1.5);
  const isCarbonyl = (c: number) => sym(c) === 'C' && nbr[c]!.some((x) => x.order === 2 && (sym(x.j) === 'O' || sym(x.j) === 'S'));

  const role: AtomRole[] = atoms.map((_, i) => ({ donor: false, acceptor: false, charge: 0, neighbors: nbr[i]!.map((x) => x.j) }));

  for (let i = 0; i < n; i++) {
    const a = atoms[i]!, s = a.symbol, h = hCount(i), r = role[i]!;
    if (s === 'O') {
      r.donor = h > 0;
      r.acceptor = !a.aromatic;
    } else if (s === 'N') {
      r.donor = h > 0;
      if (a.charge > 0) { r.acceptor = false; continue; }
      if (a.aromatic) r.acceptor = h === 0;
      else if (hasDouble(i)) r.acceptor = true;
      else if (nbr[i]!.some((x) => x.order === 3)) r.acceptor = true;
      else {
        // all single bonds: an amine accepts unless it is an amide, aniline-type, sulfonamide or similar
        const conj = heavy(i).some((x) => atoms[x.j]!.aromatic || isCarbonyl(x.j) || sym(x.j) === 'S' || sym(x.j) === 'P' || hasDouble(x.j));
        r.acceptor = !conj;
      }
    }
  }

  // negative groups: carboxyl, sulfonate / sulfate, phosphate / phosphonate (the O of the group, at pH 7)
  for (let c = 0; c < n; c++) {
    const s = sym(c);
    const os = heavy(c).filter((x) => sym(x.j) === 'O');
    if (s === 'C' && os.length === 2 && heavy(c).length <= 3 && os.some((x) => x.order === 2 || atoms[x.j]!.charge < 0) && os.every((x) => heavy(x.j).length === 1)) {
      for (const x of os) role[x.j]!.charge = -1;
    } else if ((s === 'S' && os.length >= 3) || (s === 'P' && os.length >= 3)) {
      for (const x of os) if (heavy(x.j).length === 1) role[x.j]!.charge = -1;
    }
  }

  // positive groups
  for (let i = 0; i < n; i++) {
    if (sym(i) !== 'N') continue;
    const a = atoms[i]!;
    if (a.charge > 0) {
      const nitro = nbr[i]!.some((x) => sym(x.j) === 'O' && atoms[x.j]!.charge < 0);
      if (!nitro) role[i]!.charge = 1;
    }
  }
  for (let c = 0; c < n; c++) {
    if (sym(c) !== 'C' || atoms[c]!.aromatic) continue;
    const ns = heavy(c).filter((x) => sym(x.j) === 'N');
    const others = heavy(c).filter((x) => sym(x.j) !== 'N');
    const dbl = ns.filter((x) => x.order === 2);
    if (dbl.length !== 1) continue;
    const noAcyl = ns.every((x) => !heavy(x.j).some((y) => y.j !== c && (isCarbonyl(y.j) || sym(y.j) === 'S')));
    if (ns.length === 3 && others.length === 0 && noAcyl) for (const x of ns) role[x.j]!.charge = 1; // guanidine
    else if (ns.length === 2 && others.length === 1 && sym(others[0]!.j) === 'C' && noAcyl && !atoms[others[0]!.j]!.aromatic) for (const x of ns) role[x.j]!.charge = 1; // amidine
  }
  for (let i = 0; i < n; i++) {
    if (sym(i) !== 'N' || atoms[i]!.charge !== 0 || role[i]!.charge !== 0 || atoms[i]!.aromatic) continue;
    const hv = heavy(i);
    if (hv.length === 0 || nbr[i]!.some((x) => x.order !== 1)) continue;
    const plainAmine = hv.every((x) => sym(x.j) === 'C' && !atoms[x.j]!.aromatic && !hasDouble(x.j) && nbr[x.j]!.every((y) => y.order === 1));
    if (plainAmine) role[i]!.charge = 1;
  }

  // halogens
  for (let i = 0; i < n; i++) {
    if (!['Cl', 'Br', 'I'].includes(sym(i))) continue;
    const hv = heavy(i);
    if (hv.length === 1) role[i]!.halogenOf = hv[0]!.j;
  }
  return role;
}
