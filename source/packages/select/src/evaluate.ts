import { ParseError, type Node, type SelectionIssue } from './ast';
import { AtomSelector } from './atoms';
import { compileDialect } from './dialects';
import { parseMvsSelector } from './mvs';
import { parseSelection } from './parser';

export type TermNode = Extract<Node, { type: 'term' }>;

export interface SmartsResult { ok: boolean; error?: string; matches: number[][] }

/**
 * What a selection is evaluated against. Providers are injected so this package stays pure:
 *  - `term` resolves semantic terms (protac:*, later ab:*, ternary:*, ...). Return a Set of atom
 *    indices, or a string (an error message shown to the user).
 *  - `smarts` runs a substructure search on the molecule.
 */
export interface SelectionContext {
  universe: Iterable<number>;
  term?: (t: TermNode) => Set<number> | string;
  smarts?: (pattern: string) => SmartsResult;
  /** atom table of a loaded structure: needed for pymol{} / chimerax{} / vmd{} blocks */
  atoms?: AtomSelector;
}

export interface Resolved {
  ok: boolean;
  atoms: Set<number>;
  issues: SelectionIssue[];
  /** plain-English description for the UI and the scene file (design principle 1) */
  label: string;
  /** normalised expression text; what a click/lasso should write to history (principle 2) */
  canonical: string;
}

// ---------------- evaluation ----------------
export function evaluate(node: Node, ctx: SelectionContext, issues: SelectionIssue[]): Set<number> {
  const universe = new Set(ctx.universe);
  const ev = (n: Node): Set<number> => {
    switch (n.type) {
      case 'const': return n.value === 'all' ? new Set(universe) : new Set();
      case 'or': { const r = ev(n.left); for (const a of ev(n.right)) r.add(a); return r; }
      case 'and': { const r = ev(n.left), o = ev(n.right); return new Set([...r].filter((a) => o.has(a))); }
      case 'not': { const r = ev(n.expr); return new Set([...universe].filter((a) => !r.has(a))); }
      case 'term': {
        if (!ctx.term) { issues.push({ severity: 'error', message: `No provider for "${n.ns}:" terms in this context`, pos: n.pos }); return new Set(); }
        const res = ctx.term(n);
        if (typeof res === 'string') { issues.push({ severity: 'error', message: res, pos: n.pos }); return new Set(); }
        return new Set([...res].filter((a) => universe.has(a)));
      }
      case 'dialect': {
        if (!ctx.atoms) { issues.push({ severity: 'error', message: `${n.dialect}{ } needs a loaded structure (load a PDB entry first)`, pos: n.pos }); return new Set(); }
        try {
          const hit = AtomSelector.indices(ctx.atoms.evaluate(compileDialect(n.dialect, n.text)));
          if (!hit.length) issues.push({ severity: 'warning', message: `${n.dialect}{${n.text}} matched no atoms`, pos: n.pos });
          return new Set(hit.filter((a) => universe.has(a)));
        } catch (err) {
          if (!(err instanceof ParseError)) throw err;
          issues.push({ severity: 'error', message: err.message, pos: { start: n.offset + err.pos.start, end: n.offset + err.pos.end } });
          return new Set();
        }
      }
      case 'func': {
        if (n.name === 'smarts') {
          if (n.args.length !== 1) { issues.push({ severity: 'error', message: 'smarts() takes exactly one pattern', pos: n.pos }); return new Set(); }
          if (!ctx.smarts) { issues.push({ severity: 'error', message: 'smarts() is not available in this context', pos: n.pos }); return new Set(); }
          const r = ctx.smarts(n.args[0]!);
          if (!r.ok) { issues.push({ severity: 'error', message: r.error ?? 'SMARTS search failed', pos: n.pos }); return new Set(); }
          if (!r.matches.length) issues.push({ severity: 'warning', message: `smarts("${n.args[0]}") matched nothing`, pos: n.pos });
          return new Set(r.matches.flat().filter((a) => universe.has(a)));
        }
        // atoms(1,2,10-20)
        const out = new Set<number>();
        for (const a of n.args) {
          const m = /^(\d+)(?:-(\d+))?$/.exec(a);
          if (!m) { issues.push({ severity: 'error', message: `atoms(): "${a}" is not an index or range`, pos: n.pos }); continue; }
          const lo = Number(m[1]), hi = m[2] === undefined ? lo : Number(m[2]);
          if (hi < lo) { issues.push({ severity: 'error', message: `atoms(): range ${a} is backwards`, pos: n.pos }); continue; }
          for (let i = lo; i <= hi; i++) {
            if (universe.has(i)) out.add(i);
            else issues.push({ severity: 'warning', message: `atoms(): index ${i} is not in this molecule`, pos: n.pos });
          }
        }
        return out;
      }
    }
  };
  return ev(node);
}

// ---------------- labels and canonical text ----------------
const TERM_LABELS: Record<string, string> = {
  'protac:linker': 'PROTAC linker',
  'protac:warhead': 'PROTAC warhead (target ligand)',
  'protac:e3': 'E3 ligase ligand',
  'protac:cap': 'E3 ligand cap groups',
  'protac:exit': 'Linker exit-vector atoms',
};

const prec = (n: Node) => (n.type === 'or' ? 1 : n.type === 'and' ? 2 : n.type === 'not' ? 3 : 4);

function fmt(n: Node, mode: 'label' | 'canonical'): string {
  const wrap = (child: Node, min: number) => (prec(child) < min ? `(${fmt(child, mode)})` : fmt(child, mode));
  switch (n.type) {
    case 'const': return mode === 'label' ? (n.value === 'all' ? 'all atoms' : 'no atoms') : n.value;
    case 'or': return `${wrap(n.left, 1)} or ${wrap(n.right, 2)}`;
    case 'and': return `${wrap(n.left, 2)} and ${wrap(n.right, 3)}`;
    case 'not': return `not ${wrap(n.expr, 3)}`;
    case 'dialect': return mode === 'label' ? `${{ pymol: 'PyMOL', chimerax: 'ChimeraX', vmd: 'VMD' }[n.dialect]} selection "${n.text.trim()}"` : `${n.dialect}{${n.text.trim()}}`;
    case 'func': {
      if (mode === 'label') return n.name === 'smarts' ? `atoms matching SMARTS ${n.args[0] ?? ''}` : `atoms ${n.args.join(', ')}`;
      return `${n.name}(${n.args.map((a) => (n.name === 'smarts' ? JSON.stringify(a) : a)).join(', ')})`;
    }
    case 'term': {
      const key = `${n.ns}:${n.name}`;
      const q = n.qualifier ? ` [${n.qualifier}]` : '';
      if (mode === 'label') return `${TERM_LABELS[key] ?? key}${n.args.length ? ` (${n.args.join(', ')})` : ''}${q}`;
      const nsa = n.nsArgs.length ? `(${n.nsArgs.join(', ')})` : '';
      const a = n.args.length ? `(${n.args.join(', ')})` : '';
      return `${n.ns}${nsa}:${n.name}${a}${n.qualifier ? `[${n.qualifier}]` : ''}`;
    }
  }
}
export const describeSelection = (n: Node) => fmt(n, 'label');
export const canonicalSelection = (n: Node) => fmt(n, 'canonical');

/** Parse + evaluate in one call. Never throws: parse errors come back as an error issue. */
export function resolveSelection(text: string, ctx: SelectionContext): Resolved {
  let ast: Node;
  try {
    ast = parseSelection(text);
  } catch (e) {
    if (e instanceof ParseError) return { ok: false, atoms: new Set(), issues: [{ severity: 'error', message: e.message, pos: e.pos }], label: '', canonical: text.trim() };
    throw e;
  }
  const issues: SelectionIssue[] = [];
  const atoms = evaluate(ast, ctx, issues);
  return { ok: !issues.some((i) => i.severity === 'error'), atoms, issues, label: describeSelection(ast), canonical: canonicalSelection(ast) };
}

/** The dialect of a scene file's selection (SelectionDef.expr). */
export type SceneDialect = 'semantic' | 'pymol' | 'chimerax' | 'vmd' | 'mvs' | 'smarts' | 'jmol';

/**
 * Resolve a scene selection expression against a structure. 'semantic' and the PyMOL/ChimeraX/VMD dialects use the
 * selection language; 'mvs' is a MolViewSpec JSON selector. SMARTS and Jmol are not evaluated on whole structures
 * and say so.
 */
export function resolveSceneExpression(expr: { dialect: SceneDialect; text: string }, ctx: SelectionContext): Resolved {
  if (expr.dialect === 'semantic') return resolveSelection(expr.text, ctx);
  if (expr.dialect === 'pymol' || expr.dialect === 'chimerax' || expr.dialect === 'vmd') return resolveSelection(`${expr.dialect}{${expr.text}}`, ctx);
  const fail = (message: string): Resolved => ({ ok: false, atoms: new Set(), issues: [{ severity: 'error', message }], label: '', canonical: expr.text });
  if (expr.dialect !== 'mvs') return fail(`${expr.dialect} selections are not evaluated on whole structures`);
  if (!ctx.atoms) return fail('A MolViewSpec selector needs a loaded structure');
  try {
    const hit = new Set(AtomSelector.indices(ctx.atoms.evaluate(parseMvsSelector(expr.text))));
    const universe = new Set(ctx.universe);
    const atoms = new Set([...hit].filter((a) => universe.has(a)));
    return { ok: true, atoms, issues: atoms.size ? [] : [{ severity: 'warning', message: 'The MolViewSpec selector matched no atoms' }], label: `MolViewSpec selector ${expr.text}`, canonical: expr.text };
  } catch (err) {
    if (err instanceof ParseError) return fail(err.message);
    throw err;
  }
}
