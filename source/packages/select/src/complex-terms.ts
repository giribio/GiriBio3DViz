/**
 * Semantic terms for a loaded complex, resolved to atom indices of its atom table:
 *
 *   ternary:poi | e3 | e3partners | degrader | interface | interface(poi) | interface(e3) | contacts(warhead|linker|e3-ligand|e3-cap)
 *   ab:cdr1 cdr2 cdr3 fr1 fr2 fr3 fr4 cdrs framework variable paratope epitope      ab(H):CDR3[IMGT]
 *
 * `ab(H)` / `ab(L)` mean heavy / light CHAIN TYPE; any other argument is an author chain id (so `ab(B):cdr3`
 * works when your heavy chain is called B). `[IMGT|Kabat|Chothia]` picks the numbering scheme.
 * Roles and numbering are inputs (computed elsewhere); this file only turns them into atoms.
 */
import { AtomSelector, type AtomTable, type IR } from './atoms';
import type { TermNode } from './evaluate';

export interface ResRef { chain: string; resSeq: number }

/** structural subset of @vizu/ternary's TernaryResult */
export interface TernaryLike {
  status: string;
  poi?: string;
  e3?: string;
  e3Partners: string[];
  interface: { poi: ResRef[]; e3: ResRef[] };
  ligandResidues: Partial<Record<string, ResRef[]>>;
  /** label_asym_id of the degrader ligand the roles were computed for */
  degrader: string;
}

export interface AntibodyChainLike {
  /** label_asym_id */
  asym: string;
  /** author chain id */
  authChain: string;
  /** H heavy, K/L light, A/B/D/G T-cell receptor alpha/beta/delta/gamma */
  chainType: 'H' | 'K' | 'L' | 'A' | 'B' | 'D' | 'G';
  /** sequence liabilities in the CDRs: index into the numbered sequence and severity (high | medium | low) */
  liabilities?: { index: number; severity: string }[];
  /** per scheme (lower case): region -> inclusive range of sequence indices */
  regions: Record<string, Record<string, { start: number; end: number }>>;
  /**
   * label_seq_id of the residue at index i of the sequence that was numbered. The sequence sent for numbering
   * is the ENTITY sequence, so this is i + 1 by default; it is not the order of observed residues, which would
   * silently shift whenever a loop is missing from the crystal.
   */
  labelSeqAt?: (seqIndex: number) => number;
}

export interface ComplexTermOptions {
  ternary?: TernaryLike | null;
  antibodies?: AntibodyChainLike[];
  /** scheme used when a term has no [qualifier] */
  scheme?: string;
  contactDistance?: number;
}

const REGION_ALIASES: Record<string, string[]> = {
  cdr1: ['CDR1'], cdr2: ['CDR2'], cdr3: ['CDR3'], fr1: ['FR1'], fr2: ['FR2'], fr3: ['FR3'], fr4: ['FR4'],
  cdrs: ['CDR1', 'CDR2', 'CDR3'], framework: ['FR1', 'FR2', 'FR3', 'FR4'], variable: ['FR1', 'CDR1', 'FR2', 'CDR2', 'FR3', 'CDR3', 'FR4'],
};

export function complexTerms(selector: AtomSelector, opts: ComplexTermOptions): (t: TermNode) => Set<number> | string {
  const t: AtomTable = selector.t;
  const R = opts.contactDistance ?? 4.5;
  let byResidue: Map<string, number[]> | null = null;
  let byLabelSeq: Map<string, number[]> | null = null;
  const labelSeqAtoms = (asym: string, labelSeq: number): number[] => {
    if (!byLabelSeq) {
      byLabelSeq = new Map();
      for (let i = 0; i < t.n; i++) if (t.labelSeq[i]! > 0) { const k = `${t.asym[i]}|${t.labelSeq[i]}`; (byLabelSeq.get(k) ?? byLabelSeq.set(k, []).get(k)!).push(i); }
    }
    return byLabelSeq.get(`${asym}|${labelSeq}`) ?? [];
  };
  const residueAtoms = (asym: string, resSeq: number, ins = ''): number[] => {
    if (!byResidue) {
      byResidue = new Map();
      for (let i = 0; i < t.n; i++) { const k = `${t.asym[i]}|${t.resSeq[i]}|${t.ins[i]}`; (byResidue.get(k) ?? byResidue.set(k, []).get(k)!).push(i); }
    }
    return byResidue.get(`${asym}|${resSeq}|${ins}`) ?? [];
  };
  /** residues given without an insertion code match any insertion code at that number */
  const residueAtomsAnyIns = (asym: string, resSeq: number): number[] => {
    const out: number[] = [];
    for (const ins of ['', ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ']) out.push(...residueAtoms(asym, resSeq, ins));
    return out;
  };
  const chainAtoms = (asym: string) => AtomSelector.indices(selector.evaluate({ op: 'asym', ids: [asym] }));
  const fromRefs = (refs: ResRef[]) => new Set(refs.flatMap((r) => residueAtomsAnyIns(r.chain, r.resSeq)));
  const mask = (ir: IR) => new Set(AtomSelector.indices(selector.evaluate(ir)));

  const ternaryTerm = (n: TermNode): Set<number> | string => {
    const tr = opts.ternary;
    if (!tr) return 'ternary: terms need a degrader complex: load a PDB entry and pick the degrader ligand';
    if (tr.status === 'none') return 'ternary: no protein touches this ligand, so there are no roles to select';
    const need = (c: string | undefined, what: string) => (c ? new Set(chainAtoms(c)) : `ternary:${what} is not defined for this complex (no ${what} chain was found)`);
    switch (n.name) {
      case 'poi': return need(tr.poi, 'poi');
      case 'e3': return need(tr.e3, 'e3');
      case 'e3partners': case 'e3-partners': return tr.e3Partners.length ? new Set(tr.e3Partners.flatMap(chainAtoms)) : 'ternary:e3partners: this E3 ligase has no partner chains here';
      case 'degrader': return new Set(chainAtoms(tr.degrader));
      case 'interface': {
        const side = n.args.map((a) => a.toLowerCase());
        const bad = side.find((a) => a !== 'poi' && a !== 'e3');
        if (bad) return `ternary:interface(${bad}): use poi, e3, or both`;
        if (tr.status !== 'ternary') return 'ternary:interface needs both a target and a ligase in contact with the degrader';
        const want = side.length ? side : ['poi', 'e3'];
        return fromRefs([...(want.includes('poi') ? tr.interface.poi : []), ...(want.includes('e3') ? tr.interface.e3 : [])]);
      }
      case 'contacts': {
        const part = n.args[0]?.toLowerCase();
        const refs = part ? tr.ligandResidues[part] : undefined;
        if (!part || !refs) return `ternary:contacts(part): part must be one of ${Object.keys(tr.ligandResidues).join(', ') || '(none)'}`;
        return fromRefs(refs);
      }
      default: return `Unknown ternary term "${n.name}" (available: poi, e3, e3partners, degrader, interface, contacts)`;
    }
  };

  const abTerm = (n: TermNode): Set<number> | string => {
    const abs = opts.antibodies ?? [];
    if (!abs.length) return 'ab: no antibody chains were recognised in this structure (is the numbering service running? see Antibody in the panel)';
    const scheme = (n.qualifier ?? opts.scheme ?? 'imgt').toLowerCase();
    const arg = n.nsArgs[0];
    let chains = abs;
    if (arg) {
      const a = arg.toUpperCase();
      const TCR: Record<string, string> = { TRA: 'A', TRB: 'B', TRD: 'D', TRG: 'G' }; // ab(TRB): the T-cell receptor beta chain
      const byType = a === 'H' ? abs.filter((c) => c.chainType === 'H') : a === 'L' ? abs.filter((c) => c.chainType === 'K' || c.chainType === 'L') : TCR[a] ? abs.filter((c) => c.chainType === TCR[a]) : [];
      chains = byType.length ? byType : abs.filter((c) => c.authChain.toUpperCase() === a);
      if (!chains.length) return `ab(${arg}): no antibody chain matches "${arg}" (heavy: H, light: L, T-cell receptor: TRA/TRB, or a chain id: ${abs.map((c) => c.authChain).join(', ')})`;
    }

    const antibodyAtoms = (): Set<number> => new Set(abs.flatMap((c) => chainAtoms(c.asym)));
    const polymerAtoms = (): number[] => AtomSelector.indices(selector.evaluate({ op: 'kind', kinds: ['polymer'] }));
    if (n.name === 'paratope' || n.name === 'epitope') {
      const ab = antibodyAtoms();
      const antigen = polymerAtoms().filter((i) => !ab.has(i));
      if (!antigen.length) return `ab:${n.name}: this structure has no antigen chain (only antibody chains)`;
      const abIR: IR = { op: 'asym', ids: abs.map((c) => c.asym) };
      const antIR: IR = { op: 'and', a: { op: 'kind', kinds: ['polymer'] }, b: { op: 'not', a: abIR } };
      const near = (src: IR, side: IR): IR => ({ op: 'byres', a: { op: 'and', a: side, b: { op: 'within', r: R, a: src, include: true } } });
      const ir = n.name === 'paratope' ? near(antIR, abIR) : near(abIR, antIR);
      const out = mask(ir);
      // restrict a paratope request like ab(H):paratope to the chosen chains
      if (n.name === 'paratope' && arg) { const keep = new Set(chains.flatMap((c) => chainAtoms(c.asym))); return new Set([...out].filter((i) => keep.has(i))); }
      return out;
    }

    if (n.name === 'liability' || n.name === 'liabilities' || n.name === 'liability_high') {
      const out = new Set<number>();
      for (const c of chains) {
        for (const l of c.liabilities ?? []) {
          if (n.name === 'liability_high' && l.severity !== 'high') continue;
          labelSeqAtoms(c.asym, c.labelSeqAt ? c.labelSeqAt(l.index) : l.index + 1).forEach((a) => out.add(a));
        }
      }
      return out;
    }

    const regions = REGION_ALIASES[n.name];
    if (!regions) return `Unknown antibody part "${n.name}" (available: cdr1, cdr2, cdr3, cdrs, fr1-fr4, framework, variable, paratope, epitope, liability, liability_high)`;
    const out = new Set<number>();
    for (const c of chains) {
      const table = c.regions[scheme];
      if (!table) return `ab: the ${scheme.toUpperCase()} numbering of chain ${c.authChain} is not loaded`;
      if (!Object.keys(table).length) return `ab: ${scheme.toUpperCase()} is a numbering only: it defines no CDR or framework regions. Use IMGT, Kabat, Chothia or Martin for ab:cdr3 and friends.`;
      for (const r of regions) {
        const g = table[r];
        if (!g) continue;
        for (let i = g.start; i <= g.end; i++) {
          labelSeqAtoms(c.asym, c.labelSeqAt ? c.labelSeqAt(i) : i + 1).forEach((a) => out.add(a));
        }
      }
    }
    return out;
  };

  return (n) => {
    if (n.ns === 'ternary') return ternaryTerm(n);
    if (n.ns === 'ab') return abTerm(n);
    return `Unknown namespace "${n.ns}:" in a structure selection (available: ternary, ab)`;
  };
}

/** run several term providers in turn (protac for a ligand, ternary and ab for the complex) */
export function chainTerms(...providers: ((t: TermNode) => Set<number> | string)[]) {
  return (n: TermNode): Set<number> | string => {
    const ns = n.ns;
    for (const p of providers) {
      const r = p(n);
      if (typeof r !== 'string' || !/^Unknown namespace/.test(r)) return r;
    }
    return `Unknown namespace "${ns}:" (available: protac, ternary, ab)`;
  };
}
