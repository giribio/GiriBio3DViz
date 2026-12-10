/**
 * Classic selection dialects, compiled to the shared IR in atoms.ts. Each is a documented SUBSET of the real
 * language; anything outside it is an error that names the keyword, never silently ignored.
 *
 *  PyMOL    chain/c. resi/i. resn/r. name/n. elem/e. polymer organic solvent hetatm inorganic backbone sidechain
 *           hydrogens all, byres/br., within/w. N of, X around N, X expand N, and/or/not (also & | !)
 *  ChimeraX /A:10-20@CA specs, protein nucleic ligand solvent ions backbone sidechain H all, & | ~, zones ":<5" "@<5"
 *  VMD      chain resid(to) resname name element protein nucleic water backbone sidechain hydrogen noh all,
 *           within/exwithin N of, same residue as, and/or/not
 *
 * Chains are AUTHOR chain ids (what the PDB file and every viewer shows).
 */
import { ParseError } from './ast';
import type { IR } from './atoms';

export type Dialect = 'pymol' | 'chimerax' | 'vmd';
export const DIALECTS: Dialect[] = ['pymol', 'chimerax', 'vmd'];

const and = (a: IR, b: IR): IR => ({ op: 'and', a, b });
const or = (a: IR, b: IR): IR => ({ op: 'or', a, b });
const not = (a: IR): IR => ({ op: 'not', a });

interface Tok { v: string; start: number; end: number }

/** Split on whitespace and the given single-character operators/parentheses. */
function tokenize(src: string, ops: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i]!;
    if (/\s/.test(c)) { i++; continue; }
    if (ops.includes(c)) { out.push({ v: c, start: i, end: i + 1 }); i++; continue; }
    const start = i;
    while (i < src.length && !/\s/.test(src[i]!) && !ops.includes(src[i]!)) i++;
    out.push({ v: src.slice(start, i), start, end: i });
  }
  return out;
}

class Reader {
  p = 0;
  constructor(public toks: Tok[], private src: string, private what: string) {}
  peek(): Tok | undefined { return this.toks[this.p]; }
  next(): Tok { const t = this.toks[this.p++]; if (!t) this.fail(`${this.what}: the selection ends too early`, this.src.length); return t!; }
  is(...vs: string[]) { const t = this.peek(); return !!t && vs.includes(t.v.toLowerCase()); }
  fail(msg: string, at?: number): never {
    const t = this.peek();
    const s = at ?? t?.start ?? this.src.length;
    throw new ParseError(msg, { start: s, end: Math.max(s, t?.end ?? s) });
  }
  eof() { return this.p >= this.toks.length; }
}

const num = (r: Reader, what: string): number => {
  const t = r.next();
  const n = Number(t.v);
  if (!Number.isFinite(n) || n < 0) r.fail(`${what} must be a distance in Å (got "${t.v}")`, t.start);
  return n;
};

function ranges(items: string[], r: Reader, at: Tok): [number, number][] {
  return items.map((s) => {
    const m = /^(-?\d+)(?:-(-?\d+))?$/.exec(s);
    if (!m) r.fail(`"${s}" is not a residue number or range (e.g. 10 or 10-20)`, at.start);
    const lo = Number(m![1]), hi = m![2] === undefined ? lo : Number(m![2]);
    return [Math.min(lo, hi), Math.max(lo, hi)] as [number, number];
  });
}

// ------------------------------------------------------------------ PyMOL
const PYMOL_KINDS: Record<string, IR> = {
  polymer: { op: 'kind', kinds: ['polymer'] }, 'pol.': { op: 'kind', kinds: ['polymer'] },
  'polymer.protein': { op: 'polymer', type: 'protein' }, 'polymer.nucleic': { op: 'polymer', type: 'nucleic' },
  organic: { op: 'kind', kinds: ['ligand'] }, 'org.': { op: 'kind', kinds: ['ligand'] },
  solvent: { op: 'kind', kinds: ['water'] }, 'sol.': { op: 'kind', kinds: ['water'] },
  inorganic: { op: 'kind', kinds: ['ion'] }, 'ino.': { op: 'kind', kinds: ['ion'] },
  hetatm: { op: 'not', a: { op: 'kind', kinds: ['polymer'] } }, 'het.': { op: 'not', a: { op: 'kind', kinds: ['polymer'] } },
  backbone: { op: 'backbone' }, 'bb.': { op: 'backbone' }, sidechain: { op: 'sidechain' }, 'sc.': { op: 'sidechain' },
  hydrogens: { op: 'hydrogen' }, 'h.': { op: 'hydrogen' }, all: { op: 'all' }, '*': { op: 'all' },
};

export function parsePyMol(src: string): IR {
  const r = new Reader(tokenize(src, '()&|!'), src, 'PyMOL');
  if (r.eof()) r.fail('Empty PyMOL selection', 0);
  const list = (): { items: string[]; tok: Tok } => { const t = r.next(); return { items: t.v.split('+').filter(Boolean), tok: t }; };

  function orExpr(): IR {
    let a = andExpr();
    while (r.is('or', '|')) { r.next(); a = or(a, andExpr()); }
    return a;
  }
  function andExpr(): IR {
    let a = notExpr();
    while (r.is('and', '&')) { r.next(); a = and(a, notExpr()); }
    return a;
  }
  function notExpr(): IR {
    if (r.is('not', '!')) { r.next(); return not(notExpr()); }
    let a = primary();
    for (;;) {
      if (r.is('around', 'a.', 'expand', 'x.')) {
        const k = r.next().v.toLowerCase();
        const d = num(r, `${k} distance`);
        a = { op: 'within', r: d, a, include: k.startsWith('x') || k === 'expand' };
      } else if (r.is('within', 'w.')) {
        // infix: "A within N of B" = the atoms of A that are within N of B
        r.next();
        const d = num(r, 'within distance');
        if (!r.is('of')) r.fail('Expected "of" after "within N" (e.g. polymer within 5 of resn LIG)');
        r.next();
        a = and(a, { op: 'within', r: d, a: primary(), include: true });
      } else break;
    }
    return a;
  }
  function primary(): IR {
    const t = r.next();
    const k = t.v.toLowerCase();
    if (k === '(') {
      const a = orExpr();
      if (!r.is(')')) r.fail('Expected ")"');
      r.next();
      return a;
    }
    if (k === 'chain' || k === 'c.') return { op: 'chain', ids: list().items };
    if (k === 'resi' || k === 'i.' || k === 'resid') { const l = list(); return { op: 'resi', ranges: ranges(l.items, r, l.tok) }; }
    if (k === 'resn' || k === 'r.') return { op: 'resn', names: list().items };
    if (k === 'name' || k === 'n.') return { op: 'name', names: list().items };
    if (k === 'elem' || k === 'e.') return { op: 'elem', names: list().items };
    if (k === 'byres' || k === 'br.') return { op: 'byres', a: notExpr() };
    if (k === 'within' || k === 'w.') {
      const d = num(r, 'within distance');
      if (!r.is('of')) r.fail('Expected "of" after "within N" (e.g. within 5 of resn LIG)');
      r.next();
      return { op: 'within', r: d, a: notExpr(), include: true };
    }
    if (PYMOL_KINDS[k]) return PYMOL_KINDS[k]!;
    throw new ParseError(`PyMOL keyword "${t.v}" is not supported here (supported: chain, resi, resn, name, elem, polymer, organic, solvent, inorganic, hetatm, backbone, sidechain, hydrogens, all, byres, within N of, around, expand)`, { start: t.start, end: t.end });
  }

  const ir = orExpr();
  if (!r.eof()) r.fail(`Unexpected "${r.peek()!.v}"`);
  return ir;
}

// ------------------------------------------------------------------ ChimeraX
const CX_KEYWORDS: Record<string, IR> = {
  protein: { op: 'polymer', type: 'protein' }, nucleic: { op: 'polymer', type: 'nucleic' },
  ligand: { op: 'kind', kinds: ['ligand'] }, solvent: { op: 'kind', kinds: ['water'] }, ions: { op: 'kind', kinds: ['ion'] },
  backbone: { op: 'backbone' }, sidechain: { op: 'sidechain' }, h: { op: 'hydrogen' }, all: { op: 'all' }, sel: { op: 'none' },
};

function cxSpec(tok: Tok, r: Reader): IR {
  const m = /^(#[\w.]+)?(\/[^:@]*)?(:[^@]*)?(@@?.*)?$/.exec(tok.v);
  if (!m) r.fail(`"${tok.v}" is not a ChimeraX atom spec (e.g. /A:10-20@CA)`, tok.start);
  const [, model, chains, res, atoms] = m!;
  if (!model && !chains && !res && !atoms) r.fail(`"${tok.v}" is not a ChimeraX atom spec`, tok.start);
  let ir: IR = { op: 'all' };
  if (chains && chains.length > 1) ir = and(ir, { op: 'chain', ids: chains.slice(1).split(',').filter(Boolean) });
  if (res && res.length > 1) {
    const items = res.slice(1).split(',').filter(Boolean);
    const nums = items.filter((s) => /^-?\d/.test(s)), names = items.filter((s) => !/^-?\d/.test(s));
    const parts: IR[] = [];
    if (nums.length) parts.push({ op: 'resi', ranges: ranges(nums, r, tok) });
    if (names.length) parts.push({ op: 'resn', names });
    ir = and(ir, parts.reduce(or));
  }
  if (atoms) {
    if (atoms.startsWith('@@')) r.fail('ChimeraX attribute selectors (@@) are not supported', tok.start);
    ir = and(ir, { op: 'name', names: atoms.slice(1).split(',').filter(Boolean) });
  }
  return ir;
}

export function parseChimeraX(src: string): IR {
  const r = new Reader(tokenize(src, '()&|~'), src, 'ChimeraX');
  if (r.eof()) r.fail('Empty ChimeraX selection', 0);

  function orExpr(): IR {
    let a = andExpr();
    while (r.is('|')) { r.next(); a = or(a, andExpr()); }
    return a;
  }
  function andExpr(): IR {
    let a = notExpr();
    while (r.is('&')) { r.next(); a = and(a, notExpr()); }
    return a;
  }
  function notExpr(): IR {
    if (r.is('~')) { r.next(); return not(notExpr()); }
    let a = primary();
    // zones: "<spec> :<5" residues within 5 A, "<spec> @<5" atoms within 5 A
    for (let t = r.peek(); t && /^[:@]?<\d+(\.\d+)?$/.test(t.v); t = r.peek()) {
      r.next();
      const residues = t.v.startsWith(':');
      const z: IR = { op: 'within', r: Number(t.v.replace(/^[:@]?</, '')), a, include: true };
      a = residues ? { op: 'byres', a: z } : z;
    }
    return a;
  }
  function primary(): IR {
    const t = r.next();
    if (t.v === '(') {
      const a = orExpr();
      if (!r.is(')')) r.fail('Expected ")"');
      r.next();
      return a;
    }
    const k = t.v.toLowerCase();
    if (CX_KEYWORDS[k] && k !== 'sel') return CX_KEYWORDS[k]!;
    if (/^[#/:@]/.test(t.v)) return cxSpec(t, r);
    throw new ParseError(`ChimeraX keyword "${t.v}" is not supported here (supported: atom specs like /A:10-20@CA, protein, nucleic, ligand, solvent, ions, backbone, sidechain, H, all, & | ~, zones :<5 and @<5)`, { start: t.start, end: t.end });
  }

  const ir = orExpr();
  if (!r.eof()) r.fail(`Unexpected "${r.peek()!.v}"`);
  return ir;
}

// ------------------------------------------------------------------ VMD
const VMD_KEYWORDS: Record<string, IR> = {
  all: { op: 'all' }, none: { op: 'none' }, protein: { op: 'polymer', type: 'protein' }, nucleic: { op: 'polymer', type: 'nucleic' },
  water: { op: 'kind', kinds: ['water'] }, backbone: { op: 'backbone' }, sidechain: { op: 'sidechain' }, hydrogen: { op: 'hydrogen' },
  noh: { op: 'not', a: { op: 'hydrogen' } },
};
const VMD_VALUE_STOP = new Set(['and', 'or', 'not', ')', '(', 'chain', 'resid', 'resname', 'name', 'element', 'within', 'exwithin', 'same', ...Object.keys(VMD_KEYWORDS)]);

export function parseVMD(src: string): IR {
  const r = new Reader(tokenize(src, '()'), src, 'VMD');
  if (r.eof()) r.fail('Empty VMD selection', 0);
  const values = (): Tok[] => {
    const out: Tok[] = [];
    while (!r.eof() && !VMD_VALUE_STOP.has(r.peek()!.v.toLowerCase())) out.push(r.next());
    if (!out.length) r.fail('Expected at least one value');
    return out;
  };

  function orExpr(): IR {
    let a = andExpr();
    while (r.is('or')) { r.next(); a = or(a, andExpr()); }
    return a;
  }
  function andExpr(): IR {
    let a = notExpr();
    while (r.is('and')) { r.next(); a = and(a, notExpr()); }
    return a;
  }
  function notExpr(): IR {
    if (r.is('not')) { r.next(); return not(notExpr()); }
    return primary();
  }
  function primary(): IR {
    const t = r.next();
    const k = t.v.toLowerCase();
    if (k === '(') {
      const a = orExpr();
      if (!r.is(')')) r.fail('Expected ")"');
      r.next();
      return a;
    }
    if (VMD_KEYWORDS[k]) return VMD_KEYWORDS[k]!;
    if (k === 'chain') return { op: 'chain', ids: values().map((x) => x.v) };
    if (k === 'resname') return { op: 'resn', names: values().map((x) => x.v) };
    if (k === 'name') return { op: 'name', names: values().map((x) => x.v) };
    if (k === 'element') return { op: 'elem', names: values().map((x) => x.v) };
    if (k === 'resid') {
      const vs = values();
      const out: [number, number][] = [];
      for (let i = 0; i < vs.length; i++) {
        if (vs[i + 1]?.v.toLowerCase() === 'to') {
          const lo = Number(vs[i]!.v), hi = Number(vs[i + 2]?.v);
          if (!Number.isFinite(lo) || !Number.isFinite(hi)) r.fail('Expected numbers around "to" (e.g. resid 10 to 20)', vs[i]!.start);
          out.push([Math.min(lo, hi), Math.max(lo, hi)]); i += 2;
        } else out.push(...ranges([vs[i]!.v], r, vs[i]!));
      }
      return { op: 'resi', ranges: out };
    }
    if (k === 'within' || k === 'exwithin') {
      const d = num(r, `${k} distance`);
      if (!r.is('of')) r.fail(`Expected "of" after "${k} N" (e.g. within 5 of resname LIG)`);
      r.next();
      return { op: 'within', r: d, a: notExpr(), include: k === 'within' };
    }
    if (k === 'same') {
      if (!r.is('residue')) r.fail('Only "same residue as" is supported');
      r.next();
      if (!r.is('as')) r.fail('Expected "as" (same residue as ...)');
      r.next();
      return { op: 'byres', a: notExpr() };
    }
    throw new ParseError(`VMD keyword "${t.v}" is not supported here (supported: chain, resid [to], resname, name, element, protein, nucleic, water, backbone, sidechain, hydrogen, noh, all, within/exwithin N of, same residue as)`, { start: t.start, end: t.end });
  }

  const ir = orExpr();
  if (!r.eof()) r.fail(`Unexpected "${r.peek()!.v}"`);
  return ir;
}

export function compileDialect(dialect: Dialect, text: string): IR {
  return dialect === 'pymol' ? parsePyMol(text) : dialect === 'chimerax' ? parseChimeraX(text) : parseVMD(text);
}
