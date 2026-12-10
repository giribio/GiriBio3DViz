import { beforeAll, describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import path from 'node:path';
import { matchSmarts, perceive, splitProtac, type RDKit } from '@vizu/chem';
import { CONTROLS, PROTACS } from '../../chem/src/protac-fixtures';
import {
  ParseError, canonicalSelection, describeSelection, parseSelection, protacTerm, resolveSelection,
  type Node, type SelectionContext,
} from './index';

/** Drop source positions so ASTs compare structurally. */
const strip = (n: Node): unknown => JSON.parse(JSON.stringify(n, (k, v) => (k === 'pos' ? undefined : v)));

describe('parser', () => {
  it('and binds tighter than or; not binds tightest', () => {
    expect(strip(parseSelection('a:x or b:y and c:z'))).toMatchObject({ type: 'or', right: { type: 'and' } });
    expect(strip(parseSelection('not a:x and b:y'))).toMatchObject({ type: 'and', left: { type: 'not' } });
  });

  it('parentheses override precedence; symbols mean the same as keywords', () => {
    expect(strip(parseSelection('(a:x or b:y) and c:z'))).toMatchObject({ type: 'and', left: { type: 'or' } });
    expect(strip(parseSelection('a:x | b:y & !c:z'))).toEqual(strip(parseSelection('a:x or b:y and not c:z')));
  });

  it('is case-insensitive for keywords and namespaces', () => {
    expect(strip(parseSelection('PROTAC:Linker AND NOT PROTAC:Warhead'))).toEqual(strip(parseSelection('protac:linker and not protac:warhead')));
  });

  it('parses namespace args, term args and qualifiers: ab(H):CDR3[IMGT]', () => {
    const n = parseSelection('ab(H):CDR3[IMGT]') as Extract<Node, { type: 'term' }>;
    expect(n).toMatchObject({ type: 'term', ns: 'ab', nsArgs: ['H'], name: 'cdr3', qualifier: 'IMGT', args: [] });
    expect(parseSelection('adc:site(*)')).toMatchObject({ ns: 'adc', name: 'site', args: ['*'] });
  });

  it('parses functions, quoted strings with escapes, and index ranges', () => {
    expect(parseSelection('smarts("[CX3](=O)[NX3]")')).toMatchObject({ type: 'func', name: 'smarts', args: ['[CX3](=O)[NX3]'] });
    expect(parseSelection("smarts('C\\'O')")).toMatchObject({ args: ["C'O"] });
    expect(parseSelection('atoms(1, 2, 10-20)')).toMatchObject({ type: 'func', name: 'atoms', args: ['1', '2', '10-20'] });
    expect(parseSelection('all')).toEqual({ type: 'const', value: 'all' });
  });

  it.each([
    ['', 'Empty selection', 0],
    ['protac:linker and', 'Unexpected end of selection', 17],
    ['(protac:linker', 'Expected ")"', 14],
    ['protac:linker protac:warhead', 'Unexpected "protac"', 14],
    ['foo', 'not a selection term', 0],
    ['bar(1)', 'Unknown function "bar"', 0],
    ['smarts("C', 'Unterminated string', 7],
    ['protac:linker #', 'Unexpected character "#"', 14],
    ['protac:', 'Expected a name after ":"', 7],
    ['a:b[', 'Expected a qualifier', 4],
  ])('reports %j with a message and a position', (src, msg, start) => {
    try {
      parseSelection(src);
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(ParseError);
      expect((e as ParseError).message).toContain(msg);
      expect((e as ParseError).pos.start).toBe(start);
    }
  });
});

describe('canonical text and labels', () => {
  const samples = [
    'protac:linker',
    'protac:linker and not protac:warhead',
    '(protac:linker or protac:cap) and smarts("[CX3](=O)[NX3]")',
    'not (protac:linker or protac:cap)',
    'ab(H):CDR3[IMGT] and not atoms(1, 2, 10-20)',
    'all and none',
    'a:x or b:y and c:z',
    '(a:x or b:y) and c:z',
  ];

  it.each(samples)('round-trips and is stable: %s', (src) => {
    const once = canonicalSelection(parseSelection(src));
    expect(strip(parseSelection(once))).toEqual(strip(parseSelection(src)));
    expect(canonicalSelection(parseSelection(once))).toBe(once);
  });

  it('adds parentheses only where precedence needs them', () => {
    expect(canonicalSelection(parseSelection('(a:x and b:y) or c:z'))).toBe('a:x and b:y or c:z');
    expect(canonicalSelection(parseSelection('a:x and (b:y or c:z)'))).toBe('a:x and (b:y or c:z)');
    expect(canonicalSelection(parseSelection('not (a:x and b:y)'))).toBe('not (a:x and b:y)');
  });

  it('gives plain-English labels', () => {
    expect(describeSelection(parseSelection('protac:linker and not protac:warhead'))).toBe('PROTAC linker and not PROTAC warhead (target ligand)');
    expect(describeSelection(parseSelection('protac:e3[CRBN]'))).toBe('E3 ligase ligand [CRBN]');
    expect(describeSelection(parseSelection('smarts("C=O")'))).toBe('atoms matching SMARTS C=O');
    expect(describeSelection(parseSelection('unknown:thing'))).toBe('unknown:thing');
  });
});

describe('evaluation against real degraders', () => {
  let R: RDKit;
  beforeAll(async () => {
    const require = createRequire(import.meta.url);
    const dist = path.dirname(require.resolve('@rdkit/rdkit'));
    R = await (require('@rdkit/rdkit') as (o: unknown) => Promise<RDKit>)({ locateFile: (f: string) => path.join(dist, f) });
  }, 60_000);

  const setup = (smiles: string) => {
    const input = { format: 'smiles' as const, data: smiles };
    const mol = perceive(R, input);
    const split = splitProtac(mol, (sm) => matchSmarts(R, input, sm).matches);
    const ctx: SelectionContext = {
      universe: mol.atoms.map((a) => a.index),
      term: protacTerm(split),
      smarts: (p) => matchSmarts(R, input, p),
    };
    return { mol, split, ctx };
  };
  const dbet6 = () => setup(PROTACS.find((p) => p.name === 'dBET6')!.smiles);
  const mz1 = () => setup(PROTACS.find((p) => p.name === 'MZ1')!.smiles);

  it('protac:linker resolves to exactly the splitter linker (dBET6: 17 atoms)', () => {
    const { split, ctx } = dbet6();
    const r = resolveSelection('protac:linker', ctx);
    expect(r.ok).toBe(true);
    expect(r.atoms.size).toBe(17);
    expect([...r.atoms].sort((a, b) => a - b)).toEqual(split.parts.find((p) => p.role === 'linker')!.atoms);
    expect(r.label).toBe('PROTAC linker');
  });

  it('the three parts partition the molecule; not-warhead is the complement', () => {
    const { mol, ctx } = dbet6();
    const parts = ['protac:e3', 'protac:linker', 'protac:warhead'].map((t) => resolveSelection(t, ctx).atoms);
    const union = resolveSelection('protac:e3 or protac:linker or protac:warhead', ctx).atoms;
    expect(union.size).toBe(mol.atoms.length);
    expect(parts.reduce((s, p) => s + p.size, 0)).toBe(mol.atoms.length); // disjoint
    const notWh = resolveSelection('not protac:warhead', ctx).atoms;
    expect(notWh.size).toBe(mol.atoms.length - parts[2]!.size);
    expect(resolveSelection('protac:linker and protac:warhead', ctx).atoms.size).toBe(0);
  });

  it('combines semantic terms with SMARTS: amides inside the linker', () => {
    const { ctx } = dbet6();
    const amides = resolveSelection('smarts("[CX3](=O)[NX3]")', ctx).atoms;
    const inLinker = resolveSelection('protac:linker and smarts("[CX3](=O)[NX3]")', ctx);
    const linker = resolveSelection('protac:linker', ctx).atoms;
    expect(inLinker.ok).toBe(true);
    expect(inLinker.atoms.size).toBeGreaterThan(0);
    expect([...inLinker.atoms].every((a) => linker.has(a) && amides.has(a))).toBe(true);
    expect(inLinker.atoms.size).toBeLessThan(amides.size); // amides also occur in the E3/warhead (imide, diazepine amide)
    expect(inLinker.canonical).toBe('protac:linker and smarts("[CX3](=O)[NX3]")');
  });

  it('checks the E3 family qualifier', () => {
    expect(resolveSelection('protac:e3[CRBN]', dbet6().ctx).ok).toBe(true);
    const wrong = resolveSelection('protac:e3[VHL]', dbet6().ctx);
    expect(wrong.ok).toBe(false);
    expect(wrong.issues[0]!.message).toMatch(/CRBN, not VHL/);
    expect(resolveSelection('protac:e3[vhl]', mz1().ctx).ok).toBe(true); // case-insensitive
  });

  it('exposes cap and exit-vector atoms', () => {
    const acbi1 = setup(PROTACS.find((p) => p.name === 'ACBI1')!.smiles);
    expect(resolveSelection('protac:cap', acbi1.ctx).atoms.size).toBe(6);
    const { split, ctx } = dbet6();
    expect(resolveSelection('protac:exit', ctx).atoms.size).toBe(new Set(split.exitVectors.flatMap((v) => [v.from, v.to])).size);
  });

  it('gives a clear error for a molecule that is not a PROTAC', () => {
    const jq1 = setup(CONTROLS.jq1.smiles);
    const r = resolveSelection('protac:linker', jq1.ctx);
    expect(r.ok).toBe(false);
    expect(r.atoms.size).toBe(0);
    expect(r.issues[0]!.message).toMatch(/no PROTAC parts \(splitter status: no-e3\)/);
  });

  it('reports unknown namespaces, unknown parts and missing providers', () => {
    const { ctx } = dbet6();
    expect(resolveSelection('ab:cdr3', ctx).issues[0]!.message).toMatch(/Unknown namespace "ab:"/);
    expect(resolveSelection('protac:payload', ctx).issues[0]!.message).toMatch(/Unknown PROTAC part "payload"/);
    expect(resolveSelection('protac:linker', { universe: [0, 1, 2] }).issues[0]!.message).toMatch(/No provider/);
  });

  it('handles atoms(), out-of-range indices, and SMARTS problems without throwing', () => {
    const { mol, ctx } = dbet6();
    expect([...resolveSelection('atoms(0-3)', ctx).atoms]).toEqual([0, 1, 2, 3]);
    const oob = resolveSelection(`atoms(${mol.atoms.length + 5})`, ctx);
    expect(oob.ok).toBe(true);
    expect(oob.atoms.size).toBe(0);
    expect(oob.issues[0]!.severity).toBe('warning');
    expect(resolveSelection('atoms(5-2)', ctx).ok).toBe(false);
    expect(resolveSelection('atoms(x)', ctx).ok).toBe(false);
    expect(resolveSelection('smarts("[[bad")', ctx).ok).toBe(false);
    const none = resolveSelection('smarts("[Sn]")', ctx);
    expect(none.ok).toBe(true);
    expect(none.issues[0]!.message).toMatch(/matched nothing/);
  });

  it('turns parse errors into issues with a position, not exceptions', () => {
    const r = resolveSelection('protac:linker and (', dbet6().ctx);
    expect(r.ok).toBe(false);
    expect(r.issues[0]).toMatchObject({ severity: 'error' });
    expect(r.issues[0]!.pos).toBeDefined();
  });

  it('is stable when a different molecule is loaded: same text, new atoms (principle 3)', () => {
    const text = 'protac:linker or protac:cap';
    const a = resolveSelection(text, dbet6().ctx);
    const b = resolveSelection(text, mz1().ctx);
    expect(a.ok && b.ok).toBe(true);
    expect(a.canonical).toBe(b.canonical);
    expect(a.atoms.size).toBe(17); // dBET6 linker
    expect(b.atoms.size).toBe(16); // MZ1 linker: same text, different molecule, different atoms
  });
});
