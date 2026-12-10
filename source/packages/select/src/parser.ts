import { ParseError, type DialectName, type Node, type Pos } from './ast';
import { compileDialect } from './dialects';

type Tok =
  | { t: 'word' | 'string' | 'sym'; v: string; pos: Pos }
  | { t: 'raw'; v: string; dialect: DialectName; offset: number; pos: Pos }
  | { t: 'eof'; v: ''; pos: Pos };

const SYMS = new Set(['(', ')', '[', ']', ',', ':', '&', '|', '!']);
const isWordChar = (c: string) => /[A-Za-z0-9_.\-+*]/.test(c);

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i]!;
    if (/\s/.test(c)) { i++; continue; }
    if (c === '"' || c === "'") {
      const start = i++;
      let v = '';
      while (i < src.length && src[i] !== c) {
        if (src[i] === '\\' && i + 1 < src.length) { v += src[i + 1]; i += 2; } else v += src[i++];
      }
      if (i >= src.length) throw new ParseError('Unterminated string', { start, end: src.length });
      i++;
      out.push({ t: 'string', v, pos: { start, end: i } });
    } else if (SYMS.has(c)) {
      out.push({ t: 'sym', v: c, pos: { start: i, end: i + 1 } }); i++;
    } else if (isWordChar(c)) {
      const start = i;
      while (i < src.length && isWordChar(src[i]!)) i++;
      const word = src.slice(start, i).toLowerCase();
      // dialect blocks: pymol{...} keeps its body verbatim (it has its own grammar)
      if (word === 'pymol' || word === 'chimerax' || word === 'vmd') {
        let j = i;
        while (j < src.length && /s/.test(src[j]!)) j++;
        if (src[j] === '{') {
          let depth = 0, k = j;
          for (; k < src.length; k++) { if (src[k] === '{') depth++; else if (src[k] === '}' && --depth === 0) break; }
          if (depth !== 0) throw new ParseError('Unterminated { } block', { start: j, end: src.length });
          out.push({ t: 'raw', v: src.slice(j + 1, k), dialect: word, offset: j + 1, pos: { start, end: k + 1 } });
          i = k + 1;
          continue;
        }
      }
      out.push({ t: 'word', v: src.slice(start, i), pos: { start, end: i } });
    } else {
      throw new ParseError(`Unexpected character "${c}"`, { start: i, end: i + 1 });
    }
  }
  out.push({ t: 'eof', v: '', pos: { start: src.length, end: src.length } });
  return out;
}

export const FUNCTIONS = new Set(['smarts', 'atoms']);

/** Parse a selection expression. Throws ParseError (with a source position) on bad input. */
export function parseSelection(src: string): Node {
  const toks = tokenize(src);
  let p = 0;
  const peek = () => toks[p]!;
  const next = () => toks[p++]!;
  const isSym = (v: string) => peek().t === 'sym' && peek().v === v;
  const isKw = (...kws: string[]) => peek().t === 'word' && kws.includes(peek().v.toLowerCase());
  const expectSym = (v: string, what: string) => {
    if (!isSym(v)) throw new ParseError(`Expected ${what}`, peek().pos);
    return next();
  };

  if (toks.length === 1) throw new ParseError('Empty selection', { start: 0, end: 0 });

  function parseOr(): Node {
    let left = parseAnd();
    while (isKw('or') || isSym('|')) { next(); left = { type: 'or', left, right: parseAnd() }; }
    return left;
  }
  function parseAnd(): Node {
    let left = parseNot();
    while (isKw('and') || isSym('&')) { next(); left = { type: 'and', left, right: parseNot() }; }
    return left;
  }
  function parseNot(): Node {
    if (isKw('not') || isSym('!')) { next(); return { type: 'not', expr: parseNot() }; }
    return parsePrimary();
  }
  function parseArgs(): string[] {
    expectSym('(', '"("');
    const args: string[] = [];
    if (!isSym(')')) {
      do {
        const t = peek();
        if (t.t !== 'string' && t.t !== 'word') throw new ParseError('Expected an argument', t.pos);
        args.push(next().v);
      } while (isSym(',') && next());
    }
    expectSym(')', '")"');
    return args;
  }
  function parsePrimary(): Node {
    if (isSym('(')) {
      next();
      const e = parseOr();
      expectSym(')', '")"');
      return e;
    }
    const t = peek();
    if (t.t === 'raw') {
      next();
      // validate the block now, so a bad one is caught when the scene/expression is read, with a position inside it
      try { compileDialect(t.dialect, t.v); } catch (e) {
        if (e instanceof ParseError) throw new ParseError(e.message, { start: t.offset + e.pos.start, end: t.offset + e.pos.end });
        throw e;
      }
      return { type: 'dialect', dialect: t.dialect, text: t.v, offset: t.offset, pos: t.pos };
    }
    if (t.t !== 'word') throw new ParseError(t.t === 'eof' ? 'Unexpected end of selection' : `Unexpected "${t.v}"`, t.pos);
    const first = next();
    const lower = first.v.toLowerCase();
    if (lower === 'all' || lower === 'none') {
      if (!isSym('(') && !isSym(':')) return { type: 'const', value: lower };
    }
    const nsArgs = isSym('(') ? parseArgs() : null;
    if (isSym(':')) {
      next();
      const nameTok = peek();
      if (nameTok.t !== 'word') throw new ParseError('Expected a name after ":"', nameTok.pos);
      next();
      const args = isSym('(') ? parseArgs() : [];
      let qualifier: string | undefined;
      if (isSym('[')) {
        next();
        const q = peek();
        if (q.t !== 'word' && q.t !== 'string') throw new ParseError('Expected a qualifier inside [ ]', q.pos);
        qualifier = next().v;
        expectSym(']', '"]"');
      }
      return { type: 'term', ns: first.v.toLowerCase(), nsArgs: nsArgs ?? [], name: nameTok.v.toLowerCase(), args, ...(qualifier ? { qualifier } : {}), pos: { start: first.pos.start, end: toks[p - 1]!.pos.end } };
    }
    if (nsArgs) {
      if (!FUNCTIONS.has(lower)) throw new ParseError(`Unknown function "${first.v}" (expected ${[...FUNCTIONS].join(' or ')})`, first.pos);
      return { type: 'func', name: lower, args: nsArgs, pos: { start: first.pos.start, end: toks[p - 1]!.pos.end } };
    }
    throw new ParseError(`"${first.v}" is not a selection term (try ns:name, e.g. protac:linker, or smarts("..."))`, first.pos);
  }

  const ast = parseOr();
  if (peek().t !== 'eof') throw new ParseError(`Unexpected "${peek().v}"`, peek().pos);
  return ast;
}
