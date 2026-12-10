import type { MolReport } from './types';

/**
 * Peptide perception and HELM, from the molecular graph alone.
 *
 * Residues are found as alpha-carbons (sp3 C bonded to an N and to a carbonyl C), their side chains are read from the
 * graph, and each side chain is looked up in a table that is BUILT from the 20 standard amino acids by running this same
 * code on them (so the table cannot disagree with the code). Anything else is an unknown residue "X": the peptide is
 * still reported, with that position flagged, never forced into a natural residue.
 *
 * D or L comes from the CIP label RDKit assigned to the alpha carbon (L = S, except cysteine where L = R).
 * Chains are read along amide bonds, head to tail; a ring of amides is a cyclic peptide; S-S bonds between cysteines are
 * disulfides. Bonds that join residues any other way (a side-chain isopeptide such as in glutathione) are reported as
 * `branches` and do not extend the chain.
 */

export type Chirality = 'L' | 'D' | '?' | '';
export interface PeptideResidue {
  /** 1-based position in the chain */
  position: number;
  /** one-letter code of the natural amino acid, or "X" for anything else */
  code: string;
  name: string;
  chirality: Chirality;
  /** the backbone nitrogen carries a methyl group (N-methyl amino acid, sarcosine) */
  nMethyl: boolean;
  /** heavy-atom indices of the whole residue: N, CA, C, O and side chain (not the methyl on N) */
  atoms: number[];
  /** side chain size when the residue is unknown */
  sideChainAtoms: number;
}

export interface PeptideReport {
  kind: 'linear' | 'cyclic' | 'none';
  residues: PeptideResidue[];
  /** D-amino acids in lower case, unknown residues as X */
  sequence: string;
  helm: string;
  nTerm: 'free' | 'acetyl' | 'other';
  cTerm: 'acid' | 'amide' | 'other';
  /** disulfide bridges as pairs of 1-based residue positions */
  disulfides: [number, number][];
  /** residues the table does not know */
  unknown: number[];
  /** bonds that join residues other than by a backbone amide (side-chain isopeptides, lactams) */
  branches: { from: number; to: number; kind: string }[];
  notes: string[];
}

interface Info { code: string; name: string }

/** the 20 standard amino acids: one-letter code, three-letter name, free amino acid SMILES (L form, drawn as in PubChem) */
export const STANDARD: { code: string; name: string; smiles: string }[] = [
  { code: 'G', name: 'Gly', smiles: 'NCC(=O)O' }, { code: 'A', name: 'Ala', smiles: 'N[C@@H](C)C(=O)O' },
  { code: 'V', name: 'Val', smiles: 'N[C@@H](C(C)C)C(=O)O' }, { code: 'L', name: 'Leu', smiles: 'N[C@@H](CC(C)C)C(=O)O' },
  { code: 'I', name: 'Ile', smiles: 'N[C@@H]([C@@H](C)CC)C(=O)O' }, { code: 'M', name: 'Met', smiles: 'N[C@@H](CCSC)C(=O)O' },
  { code: 'F', name: 'Phe', smiles: 'N[C@@H](Cc1ccccc1)C(=O)O' }, { code: 'Y', name: 'Tyr', smiles: 'N[C@@H](Cc1ccc(O)cc1)C(=O)O' },
  { code: 'W', name: 'Trp', smiles: 'N[C@@H](Cc1c[nH]c2ccccc12)C(=O)O' }, { code: 'H', name: 'His', smiles: 'N[C@@H](Cc1c[nH]cn1)C(=O)O' },
  { code: 'S', name: 'Ser', smiles: 'N[C@@H](CO)C(=O)O' }, { code: 'T', name: 'Thr', smiles: 'N[C@@H]([C@@H](C)O)C(=O)O' },
  { code: 'C', name: 'Cys', smiles: 'N[C@@H](CS)C(=O)O' }, { code: 'N', name: 'Asn', smiles: 'N[C@@H](CC(N)=O)C(=O)O' },
  { code: 'Q', name: 'Gln', smiles: 'N[C@@H](CCC(N)=O)C(=O)O' }, { code: 'D', name: 'Asp', smiles: 'N[C@@H](CC(=O)O)C(=O)O' },
  { code: 'E', name: 'Glu', smiles: 'N[C@@H](CCC(=O)O)C(=O)O' }, { code: 'K', name: 'Lys', smiles: 'N[C@@H](CCCCN)C(=O)O' },
  { code: 'R', name: 'Arg', smiles: 'N[C@@H](CCCNC(N)=N)C(=O)O' }, { code: 'P', name: 'Pro', smiles: 'N1CCC[C@H]1C(=O)O' },
];

/** side-chain SMILES (L, written for N[C@@H](R)C(=O)...) used to build peptides from a sequence */
export const SIDE_CHAINS: Record<string, string> = {
  G: '', A: 'C', V: 'C(C)C', L: 'CC(C)C', I: '[C@@H](C)CC', M: 'CCSC', F: 'Cc1ccccc1', Y: 'Cc1ccc(O)cc1', W: 'Cc1c[nH]c2ccccc12',
  H: 'Cc1c[nH]cn1', S: 'CO', T: '[C@@H](C)O', C: 'CS', N: 'CC(N)=O', Q: 'CCC(N)=O', D: 'CC(=O)O', E: 'CCC(=O)O', K: 'CCCCN',
  R: 'CCCNC(N)=N', P: '',
};

// ------------------------------------------------------------------------------------------------ graph helpers
interface G { n: number; adj: number[][]; el: (i: number) => string; order: (a: number, b: number) => number; mol: MolReport }

function graph(mol: MolReport): G {
  const adj: number[][] = Array.from({ length: mol.atoms.length }, () => []);
  const ord = new Map<string, number>();
  for (const b of mol.bonds) { adj[b.a]!.push(b.b); adj[b.b]!.push(b.a); ord.set(`${Math.min(b.a, b.b)}-${Math.max(b.a, b.b)}`, b.aromatic ? 1.5 : b.order); }
  return { n: mol.atoms.length, adj, el: (i) => mol.atoms[i]!.symbol, order: (a, b) => ord.get(`${Math.min(a, b)}-${Math.max(a, b)}`) ?? 0, mol };
}

interface Res { n: number; ca: number; c: number; o: number; side: number[]; pro: boolean }

/** the carbonyl O of a carbon (double bond), or -1 */
const carbonylO = (g: G, c: number) => g.adj[c]!.find((x) => g.el(x) === 'O' && g.order(c, x) === 2) ?? -1;

function findResidues(g: G): Res[] {
  const out: Res[] = [];
  for (let ca = 0; ca < g.n; ca++) {
    if (g.el(ca) !== 'C' || g.mol.atoms[ca]!.aromatic) continue;
    if (g.adj[ca]!.some((x) => g.order(ca, x) !== 1)) continue; // sp3 only
    const nbrs = g.adj[ca]!;
    const cs = nbrs.filter((x) => g.el(x) === 'C' && carbonylO(g, x) >= 0 && g.adj[x]!.some((y) => y !== ca && y !== carbonylO(g, x) && (g.el(y) === 'N' || g.el(y) === 'O')));
    const ns = nbrs.filter((x) => g.el(x) === 'N' && !g.adj[x]!.some((y) => g.el(y) === 'O' && g.order(x, y) === 2) && g.mol.atoms[x]!.aromatic === false);
    if (cs.length !== 1 || ns.length < 1) continue;
    const c = cs[0]!;
    // the amine: not an amide N of a side chain; choose the N that is not a side-chain N (alpha amines have only the backbone role)
    const n = ns[0]!;
    out.push({ n, ca, c, o: carbonylO(g, c), side: [], pro: false });
  }
  return out;
}

/** side chain atoms of each residue; stops at other residues' backbone and at S-S bonds */
function sideChains(g: G, res: Res[]): void {
  const backbone = new Set<number>();
  for (const r of res) { backbone.add(r.n); backbone.add(r.ca); backbone.add(r.c); backbone.add(r.o); }
  for (const r of res) {
    const seen = new Set<number>([r.ca]);
    const q = [r.ca];
    for (let i = 0; i < q.length; i++) {
      const a = q[i]!;
      for (const b of g.adj[a]!) {
        if (seen.has(b)) continue;
        if (b === r.n || b === r.c) continue;
        if (backbone.has(b)) continue;
        if (g.el(a) === 'S' && g.el(b) === 'S') continue; // never cross a disulfide
        seen.add(b); q.push(b);
      }
    }
    seen.delete(r.ca);
    r.side = [...seen];
    r.pro = r.side.some((a) => g.adj[a]!.includes(r.n));
  }
}

/** a short signature of a side chain: element counts, aromatic atoms, beta-carbon branching, proline ring */
function signature(g: G, r: Res): string {
  const cnt: Record<string, number> = { C: 0, N: 0, O: 0, S: 0, X: 0 };
  let ar = 0;
  for (const a of r.side) { const e = g.el(a); cnt[e in cnt ? e : 'X']!++; if (g.mol.atoms[a]!.aromatic) ar++; }
  const beta = g.adj[r.ca]!.find((x) => r.side.includes(x));
  const bdeg = beta === undefined ? 0 : g.adj[beta]!.filter((x) => x === r.ca || r.side.includes(x)).length;
  return `C${cnt.C}N${cnt.N}O${cnt.O}S${cnt.S}X${cnt.X}|ar${ar}|b${bdeg}|${r.pro ? 'p' : ''}`;
}

export interface Reference { table: Map<string, Info> }

/** Build the side-chain table by perceiving the 20 standard amino acids with the same code. */
export function buildReference(perceive: (smiles: string) => MolReport): Reference {
  const table = new Map<string, Info>();
  for (const aa of STANDARD) {
    const g = graph(perceive(aa.smiles));
    const res = findResidues(g);
    if (res.length !== 1) throw new Error(`reference ${aa.name}: expected one residue, found ${res.length}`);
    sideChains(g, res);
    const sig = signature(g, res[0]!);
    if (table.has(sig)) throw new Error(`reference side chains ${table.get(sig)!.name} and ${aa.name} have the same signature`);
    table.set(sig, { code: aa.code, name: aa.name });
  }
  return { table };
}

const hasMethyl = (g: G, n: number, exclude: Set<number>) => g.adj[n]!.some((x) => !exclude.has(x) && g.el(x) === 'C' && g.adj[x]!.length === 1);

// ------------------------------------------------------------------------------------------------ perception
export function perceivePeptide(mol: MolReport, ref: Reference): PeptideReport {
  const none = (note: string): PeptideReport => ({ kind: 'none', residues: [], sequence: '', helm: '', nTerm: 'free', cTerm: 'acid', disulfides: [], unknown: [], branches: [], notes: [note] });
  if (!mol.valid) return none('The structure could not be read.');
  const g = graph(mol);
  const res = findResidues(g);
  if (res.length < 2) return none('Fewer than two amino-acid residues.');
  sideChains(g, res);

  // links: carbonyl C of residue i bonded to the backbone N of residue j
  const byN = new Map(res.map((r, i) => [r.n, i]));
  const next = new Map<number, number>();
  const prev = new Map<number, number>();
  for (let i = 0; i < res.length; i++) {
    for (const x of g.adj[res[i]!.c]!) {
      const j = byN.get(x);
      if (j !== undefined && j !== i) { next.set(i, j); prev.set(j, i); }
    }
  }
  // chains: start at residues with no predecessor; a cycle has none
  const starts = res.map((_, i) => i).filter((i) => !prev.has(i));
  const notes: string[] = [];
  const walk = (s: number) => { const out = [s]; const seen = new Set(out); for (let a = next.get(s); a !== undefined && !seen.has(a); a = next.get(a)) { out.push(a); seen.add(a); } return out; };
  let chain: number[];
  let cyclic = false;
  if (starts.length) {
    const chains = starts.map(walk).sort((a, b) => b.length - a.length);
    chain = chains[0]!;
    if (chains.length > 1) notes.push(`${chains.length} separate peptide chains found; the longest (${chain.length} residues) is shown.`);
  } else {
    // every residue has a predecessor: a ring. Start at the one the SMILES lists first
    const s = 0;
    chain = walk(s);
    cyclic = chain.length === res.length && next.get(chain[chain.length - 1]!) === s;
    if (!cyclic) notes.push('The residues form a ring that could not be read as one head-to-tail cycle.');
  }
  if (chain.length < 2) return none('Fewer than two residues are joined by backbone amide bonds.');

  // residue records
  const residues: PeptideResidue[] = chain.map((idx, k) => {
    const r = res[idx]!;
    const own = new Set([r.n, r.ca, r.c, r.o, ...r.side]);
    const info = ref.table.get(signature(g, r));
    const cip = mol.atoms[r.ca]!.cip;
    const gly = info?.code === 'G';
    const natural = !!info;
    const lIsS = info?.code !== 'C';
    const chir: Chirality = gly ? '' : cip === 'R' || cip === 'S' ? (cip === 'S' === lIsS ? 'L' : 'D') : '?';
    return {
      position: k + 1, code: info?.code ?? 'X', name: info?.name ?? 'unknown', chirality: natural ? chir : '?',
      nMethyl: hasMethyl(g, r.n, new Set([r.ca, ...(prev.has(idx) ? [res[prev.get(idx)!]!.c] : [])])) && !r.pro,
      atoms: [...own], sideChainAtoms: r.side.length,
    };
  });
  const unknown = residues.filter((r) => r.code === 'X').map((r) => r.position);
  if (unknown.length) notes.push(`${unknown.length} residue${unknown.length > 1 ? 's' : ''} not among the 20 standard amino acids (marked X).`);

  // termini
  const first = res[chain[0]!]!, last = res[chain[chain.length - 1]!]!;
  let nTerm: PeptideReport['nTerm'] = 'free';
  let cTerm: PeptideReport['cTerm'] = 'acid';
  if (!cyclic) {
    const acyl = g.adj[first.n]!.find((x) => x !== first.ca && g.el(x) === 'C' && carbonylO(g, x) >= 0);
    if (acyl !== undefined) nTerm = g.adj[acyl]!.filter((y) => g.el(y) === 'C').length === 1 && g.adj[acyl]!.length === 3 && g.adj[g.adj[acyl]!.find((y) => g.el(y) === 'C')!]!.length === 1 ? 'acetyl' : 'other';
    else if (g.adj[first.n]!.some((x) => x !== first.ca)) nTerm = 'other';
    const lastNbr = g.adj[last.c]!.filter((x) => x !== last.ca && x !== last.o);
    if (lastNbr.length === 1) {
      const t = lastNbr[0]!;
      cTerm = g.el(t) === 'O' && g.adj[t]!.length === 1 ? 'acid' : g.el(t) === 'N' && g.adj[t]!.length === 1 ? 'amide' : 'other';
    } else cTerm = 'other';
  }

  // disulfides between cysteine side chains
  const posOf = new Map<number, number>();
  chain.forEach((idx, k) => res[idx]!.side.forEach((a) => posOf.set(a, k + 1)));
  const disulfides: [number, number][] = [];
  for (const b of mol.bonds) {
    if (g.el(b.a) === 'S' && g.el(b.b) === 'S') {
      const pa = posOf.get(b.a), pb = posOf.get(b.b);
      if (pa && pb && pa !== pb) disulfides.push([Math.min(pa, pb), Math.max(pa, pb)]);
    }
  }
  disulfides.sort((a, b) => a[0] - b[0] || a[1] - b[1]);

  // bonds between residues that are not backbone amides (e.g. a side-chain acyl on an amine)
  const branches: PeptideReport['branches'] = [];
  const resOf = new Map<number, number>();
  chain.forEach((idx, k) => { const r = res[idx]!; for (const a of [r.n, r.ca, r.c, r.o, ...r.side]) resOf.set(a, k + 1); });
  for (const b of mol.bonds) {
    const pa = resOf.get(b.a), pb = resOf.get(b.b);
    if (!pa || !pb || pa === pb) continue;
    const backbonePair = (g.el(b.a) === 'C' && g.el(b.b) === 'N' || g.el(b.a) === 'N' && g.el(b.b) === 'C') && Math.abs(pa - pb) === 1;
    const wrap = cyclic && ((pa === 1 && pb === chain.length) || (pb === 1 && pa === chain.length));
    const ss = g.el(b.a) === 'S' && g.el(b.b) === 'S';
    if (!backbonePair && !wrap && !ss) branches.push({ from: Math.min(pa, pb), to: Math.max(pa, pb), kind: `${g.el(b.a)}-${g.el(b.b)} bond between residues ${Math.min(pa, pb)} and ${Math.max(pa, pb)}` });
  }
  if (branches.length) notes.push('Some residues are joined by bonds other than the backbone amide (side-chain links); they are listed as branches, not read as sequence.');
  // an acylated side-chain amine can also leave a residue with a "free" alpha end: say so
  const seq = residues.map((r) => (r.chirality === 'D' ? r.code.toLowerCase() : r.code)).join('');
  const rep: PeptideReport = { kind: cyclic ? 'cyclic' : 'linear', residues, sequence: seq, helm: '', nTerm, cTerm, disulfides, unknown, branches, notes };
  rep.helm = toHelm(rep);
  return rep;
}

// ------------------------------------------------------------------------------------------------ HELM
const helmToken = (r: PeptideResidue): string => {
  if (r.code === 'X') return 'X';
  const d = r.chirality === 'D';
  if (!d && !r.nMethyl) return r.code;
  return `[${r.nMethyl ? 'me' : ''}${d ? 'd' : ''}${r.code}]`;
};

export function toHelm(p: Pick<PeptideReport, 'kind' | 'residues' | 'nTerm' | 'cTerm' | 'disulfides'>): string {
  const toks: string[] = [];
  if (p.nTerm === 'acetyl') toks.push('[ac]');
  const off = toks.length;
  toks.push(...p.residues.map(helmToken));
  if (p.cTerm === 'amide') toks.push('[am]');
  const conns: string[] = [];
  const n = p.residues.length;
  if (p.kind === 'cyclic') conns.push(`PEPTIDE1,PEPTIDE1,${n + off}:R2-${1 + off}:R1`);
  for (const [a, b] of p.disulfides) conns.push(`PEPTIDE1,PEPTIDE1,${a + off}:R3-${b + off}:R3`);
  return `PEPTIDE1{${toks.join('.')}}$${conns.join('|')}$$$V2.0`;
}

export interface ParsedHelm {
  /** residues in order, with caps removed */
  residues: { code: string; d: boolean; nMethyl: boolean }[];
  nCap: 'free' | 'acetyl';
  cCap: 'acid' | 'amide';
  cyclic: boolean;
  disulfides: [number, number][];
}

/** Read the simple single-chain HELM this module writes (natural residues, [dX], [meX], [ac], [am], head-to-tail and R3-R3 bridges). */
export function parseHelm(text: string): ParsedHelm {
  const m = /^PEPTIDE1\{([^}]*)\}(?:\$([^$]*)\$[^$]*\$[^$]*(?:\$V2\.0)?)?$/.exec(text.trim());
  if (!m) throw new Error('Not a single-chain peptide HELM string like PEPTIDE1{A.C.D.E}$$$$V2.0');
  const raw = m[1]!.split('.').map((t) => t.trim()).filter(Boolean);
  if (!raw.length) throw new Error('The HELM string has no residues.');
  const nCap = raw[0] === '[ac]' ? 'acetyl' : 'free';
  const cCap = raw[raw.length - 1] === '[am]' ? 'amide' : 'acid';
  const off = nCap === 'acetyl' ? 1 : 0;
  const body = raw.slice(off, raw.length - (cCap === 'amide' ? 1 : 0));
  const residues = body.map((t) => {
    const mm = /^(?:([A-Z])|\[(me)?(d)?([A-Z])\])$/.exec(t);
    if (!mm) throw new Error(`Residue "${t}" is not supported (use a one-letter code, [dX] or [meX]).`);
    const code = mm[1] ?? mm[4]!;
    if (!(code in SIDE_CHAINS)) throw new Error(`"${code}" is not one of the 20 standard amino acids.`);
    return { code, d: !!mm[3], nMethyl: !!mm[2] };
  });
  let cyclic = false;
  const disulfides: [number, number][] = [];
  for (const c of (m[2] ?? '').split('|').filter(Boolean)) {
    const cm = /^PEPTIDE1,PEPTIDE1,(\d+):(R\d)-(\d+):(R\d)$/.exec(c);
    if (!cm) throw new Error(`Connection "${c}" is not supported.`);
    const a = Number(cm[1]) - off, b = Number(cm[3]) - off;
    if (cm[2] === 'R2' && cm[4] === 'R1' && a === residues.length && b === 1) cyclic = true;
    else if (cm[2] === 'R3' && cm[4] === 'R3') {
      if (residues[a - 1]?.code !== 'C' || residues[b - 1]?.code !== 'C') throw new Error('R3-R3 connections are supported between cysteines only.');
      disulfides.push([Math.min(a, b), Math.max(a, b)]);
    } else throw new Error(`Connection "${c}" is not supported.`);
  }
  return { residues, nCap, cCap, cyclic, disulfides };
}

/** one-letter sequence (D-amino acids in lower case) to a HELM-style description */
export function parseSequence(seq: string): ParsedHelm {
  const s = seq.replace(/\s+/g, '');
  if (!s) throw new Error('Empty sequence.');
  const residues = [...s].map((ch) => {
    const code = ch.toUpperCase();
    if (!(code in SIDE_CHAINS)) throw new Error(`"${ch}" is not one of the 20 standard amino acids (use letters ACDEFGHIKLMNPQRSTVWY; lower case = D-amino acid).`);
    return { code, d: ch !== code, nMethyl: false };
  });
  return { residues, nCap: 'free', cCap: 'acid', cyclic: false, disulfides: [] };
}

// ------------------------------------------------------------------------------------------------ SMILES from a sequence

/** SMILES of a peptide described by parseSequence / parseHelm (natural residues, D, N-methyl, caps, cycle, disulfides) */
export function peptideSmiles(p: ParsedHelm): string {
  const n = p.residues.length;
  if (p.cyclic && (p.nCap === 'acetyl' || p.cCap === 'amide')) throw new Error('A head-to-tail cyclic peptide has no free ends to cap.');
  if (p.cyclic && n < 2) throw new Error('A cyclic peptide needs at least two residues.');
  const bridge = new Map<number, string>();
  p.disulfides.forEach(([a, b], i) => { const label = `%${30 + i}`; bridge.set(a, label); bridge.set(b, label); });
  let s = p.nCap === 'acetyl' ? 'CC(=O)' : '';
  p.residues.forEach((r, i) => {
    const pos = i + 1;
    const ringN = p.cyclic && pos === 1 ? '%20' : '';
    const nme = r.nMethyl ? '(C)' : '';
    const bridgeLabel = bridge.get(pos) ?? '';
    let side = SIDE_CHAINS[r.code]!;
    if (bridgeLabel && r.code === 'C') side = `CS${bridgeLabel}`;
    const last = pos === n;
    const carbonyl = p.cyclic && last ? 'C%20(=O)' : 'C(=O)';
    if (r.code === 'G') { s += `N${ringN}${nme}C${carbonyl}`; return; }
    if (r.code === 'P') {
      const tag = r.d ? '@@' : '@';
      s += `N${ringN}1CCC[C${tag}H]1${carbonyl}`; return;
    }
    const tag = r.d ? '@' : '@@';
    // a D residue mirrors its alpha carbon only; the side-chain centre of Ile and Thr is kept as written
    s += `N${ringN}${nme}[C${tag}H](${side})${carbonyl}`;
  });
  s = s.replace(/\(\)/g, '');
  if (!p.cyclic) s += p.cCap === 'amide' ? 'N' : 'O';
  return s;
}
