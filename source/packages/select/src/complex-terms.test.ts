import { beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { matchSmarts, perceive, splitProtac, type RDKit } from '@vizu/chem';
import { assignTernaryRoles, type PartRole } from '@vizu/ternary';
import type { NumberResponse } from '@vizu/antibody';
import { AtomSelector, chainTerms, complexTerms, parseSelection, protacTerm, resolveSelection, type AntibodyChainLike, type TernaryLike } from './index';
import { loadTable, oneLetter, type Loaded } from './test-table';

const fixtures = path.resolve(__dirname, '../../../tests/fixtures');
const ctxFor = (L: Loaded, opts: Parameters<typeof complexTerms>[1]) => ({ universe: Array.from({ length: L.table.n }, (_, i) => i), atoms: L.selector, term: complexTerms(L.selector, opts) });
const spell = (L: Loaded, atoms: Iterable<number>) => {
  // residues in sequence order, as one-letter codes, read straight from the residue names in the file
  const res = new Map<number, string>();
  for (const i of atoms) res.set(L.table.labelSeq[i]!, oneLetter(L.table.resName[i]!));
  return [...res].sort((a, b) => a[0] - b[0]).map(([, c]) => c).join('');
};
const near = (L: Loaded, a: number[], b: number[], r = 4.5) => {
  const { x, y, z } = L.table; const hit = new Set<number>();
  for (const i of a) for (const j of b) { const dx = x[i]! - x[j]!, dy = y[i]! - y[j]!, dz = z[i]! - z[j]!; if (dx * dx + dy * dy + dz * dz <= r * r) { hit.add(i); break; } }
  return hit;
};
const byresOf = (L: Loaded, atoms: Set<number>) => {
  const keys = new Set([...atoms].map((i) => `${L.table.asym[i]}|${L.table.labelSeq[i]}|${L.table.resSeq[i]}`));
  const out = new Set<number>(); for (let i = 0; i < L.table.n; i++) if (keys.has(`${L.table.asym[i]}|${L.table.labelSeq[i]}|${L.table.resSeq[i]}`) && L.table.kind[i] === 'polymer') out.add(i);
  return out;
};

describe('ternary terms on PDB 5T35 (MZ1: BRD4 + VHL)', () => {
  let L: Loaded; let tern: TernaryLike; let R: RDKit;
  beforeAll(async () => {
    L = await loadTable('5t35.bcif');
    const require = createRequire(import.meta.url);
    const dist = path.dirname(require.resolve('@rdkit/rdkit'));
    R = await (require('@rdkit/rdkit') as (o: unknown) => Promise<RDKit>)({ locateFile: (f: string) => path.join(dist, f) });
    const sdf = fs.readFileSync(path.join(fixtures, '5t35-lig-I.sdf'), 'utf8').split('\n').slice(0, 200).join('\n').replace(/M {2}END[\s\S]*/, 'M  END\n');
    const input = { format: 'molblock' as const, data: sdf };
    const mol = perceive(R, input);
    const split = splitProtac(mol, (s) => matchSmarts(R, input, s).matches);
    const xyz = sdf.split('\n').slice(4, 4 + mol.atoms.length).map((l) => [Number(l.slice(0, 10)), Number(l.slice(10, 20)), Number(l.slice(20, 30))] as const);
    const protein = []; for (let i = 0; i < L.table.n; i++) if (L.table.kind[i] === 'polymer') protein.push({ chain: L.table.asym[i]!, resSeq: L.table.resSeq[i]!, comp: L.table.resName[i]!, x: L.table.x[i]!, y: L.table.y[i]!, z: L.table.z[i]! });
    const r = assignTernaryRoles(protein, split.parts.flatMap((p) => p.atoms.map((a) => ({ x: xyz[a]![0], y: xyz[a]![1], z: xyz[a]![2], role: p.role as PartRole }))), [...L.description].map(([id, description]) => ({ id, description })));
    tern = { ...r, degrader: 'I' } as TernaryLike;
  }, 90_000);

  const sel = (text: string) => resolveSelection(text, ctxFor(L, { ternary: tern }));
  const chainSize = (asym: string) => L.table.asym.filter((a) => a === asym).length;

  it('poi / e3 / partners / degrader are the chains the contacts found (sizes read from the file)', () => {
    expect(sel('ternary:poi').atoms.size).toBe(chainSize('A'));
    expect(sel('ternary:e3').atoms.size).toBe(chainSize('D'));
    expect(sel('ternary:e3partners').atoms.size).toBe(chainSize('B') + chainSize('C'));
    expect(sel('ternary:degrader').atoms.size).toBe(69);
  });

  it('the interface equals a brute-force residue-level contact search between the two proteins', () => {
    const idx = (asym: string) => { const o: number[] = []; L.table.asym.forEach((a, i) => { if (a === asym) o.push(i); }); return o; };
    const A = idx('A'), D = idx('D');
    const wantPoi = byresOf(L, near(L, A, D)), wantE3 = byresOf(L, near(L, D, A));
    expect(sel('ternary:interface(poi)').atoms).toEqual(wantPoi);
    expect(sel('ternary:interface(e3)').atoms).toEqual(wantE3);
    expect(sel('ternary:interface').atoms).toEqual(new Set([...wantPoi, ...wantE3]));
    expect(sel('ternary:interface(poi, e3)').atoms.size).toBe(wantPoi.size + wantE3.size);
  });

  it('contacts(part) are residues really within 4.5 A of that part', () => {
    const w = sel('ternary:contacts(warhead)');
    expect(w.ok).toBe(true);
    expect(w.atoms.size).toBeGreaterThan(20);
    // every selected residue has an atom within 4.5 A of some ligand atom
    const lig = []; L.table.asym.forEach((a, i) => { if (a === 'I') lig.push(i); });
    const closeResidues = byresOf(L, near(L, [...w.atoms], lig as number[]));
    expect(closeResidues).toEqual(w.atoms);
  });

  it('compose with dialects and other terms', () => {
    const r = sel('ternary:interface and pymol{name CA}');
    expect(r.ok).toBe(true);
    expect(r.atoms.size).toBe(L.table.atomName.reduce((s, n, i) => s + (n === 'CA' && sel('ternary:interface').atoms.has(i) ? 1 : 0), 0));
    expect(sel('ternary:poi and not ternary:interface').atoms.size).toBe(chainSize('A') - sel('ternary:interface(poi)').atoms.size);
  });

  it('explain themselves when they cannot resolve', () => {
    expect(resolveSelection('ternary:poi', ctxFor(L, {})).issues[0]!.message).toMatch(/need a degrader complex/);
    expect(sel('ternary:interface(foo)').issues[0]!.message).toMatch(/use poi, e3, or both/);
    expect(sel('ternary:contacts(bogus)').issues[0]!.message).toMatch(/part must be one of/);
    expect(sel('ternary:wat').issues[0]!.message).toMatch(/Unknown ternary term/);
    expect(sel('ab:cdr3').issues[0]!.message).toMatch(/no antibody chains were recognised/);
    expect(sel('foo:bar').issues[0]!.message).toMatch(/Unknown namespace "foo:"/);
  });

  it('chainTerms tries protac then ternary then ab', () => {
    const t = chainTerms(protacTerm({ status: 'ok', parts: [{ role: 'linker', atoms: [3, 4] }], exitVectors: [] }), complexTerms(L.selector, { ternary: tern }));
    const ctx = { universe: Array.from({ length: L.table.n }, (_, i) => i), term: t };
    expect(resolveSelection('protac:linker', ctx).atoms).toEqual(new Set([3, 4]));
    expect(resolveSelection('ternary:degrader', ctx).atoms.size).toBe(69);
    expect(resolveSelection('zzz:q', ctx).issues[0]!.message).toMatch(/available: protac, ternary, ab/);
  });
});

describe('antibody terms on PDB 1N8Z (trastuzumab Fab + HER2)', () => {
  let L: Loaded; let chains: AntibodyChainLike[];
  const numbering = (scheme: string): NumberResponse => JSON.parse(fs.readFileSync(path.resolve(__dirname, `../../antibody/src/__fixtures__/1n8z-${scheme}.json`), 'utf8'));

  beforeAll(async () => {
    L = await loadTable('1n8z.bcif');
    // sanity: the entity sequence in the file is exactly what the recorded numbering was computed on
    expect(L.sequence.get('B')!.startsWith('EVQLVESGGGLVQPGGSLRLSC')).toBe(true);
    const mk = (asym: string, id: string, type: 'H' | 'K'): AntibodyChainLike => ({
      asym, authChain: asym, chainType: type,
      regions: Object.fromEntries(['imgt', 'kabat', 'chothia'].map((s) => [s, Object.fromEntries(Object.entries(numbering(s).results.find((r) => r.id === id)!.domains[0]!.regions).map(([k, v]) => [k, { start: v!.start, end: v!.end }]))])),
    });
    chains = [mk('B', 'B', 'H'), mk('A', 'A', 'K')];
  }, 60_000);
  const sel = (text: string) => resolveSelection(text, ctxFor(L, { antibodies: chains }));

  it('CDR residues are exactly the published CDR sequences, spelled from the residue names in the file', () => {
    expect(spell(L, sel('ab(H):cdr1').atoms)).toBe('GFNIKDTY');
    expect(spell(L, sel('ab(H):cdr2').atoms)).toBe('IYPTNGYT');
    expect(spell(L, sel('ab(H):cdr3').atoms)).toBe('SRWGGDGFYAMDY');
    expect(spell(L, sel('ab(L):cdr1').atoms)).toBe('QDVNTA');
    expect(spell(L, sel('ab(L):cdr2').atoms)).toBe('SAS');
    expect(spell(L, sel('ab(L):cdr3').atoms)).toBe('QQHYTTPPT');
  });

  it('scheme qualifiers change the boundaries; chain ids work as well as H/L', () => {
    expect(spell(L, sel('ab(H):cdr2[Kabat]').atoms)).toBe('RIYPTNGYTRYADSVKG');
    expect(spell(L, sel('ab(H):cdr1[kabat]').atoms)).toBe('DTYIH');
    expect(spell(L, sel('ab(H):cdr1[Chothia]').atoms)).toBe('GFNIKDT');
    expect(sel('ab(B):cdr3').atoms).toEqual(sel('ab(H):cdr3').atoms); // B is the heavy chain
    expect(sel('ab:cdr3').atoms.size).toBe(sel('ab(H):cdr3').atoms.size + sel('ab(L):cdr3').atoms.size);
    expect(sel('ab(H):cdrs').atoms.size).toBe(['cdr1', 'cdr2', 'cdr3'].reduce((s, c) => s + sel(`ab(H):${c}`).atoms.size, 0));
  });

  it('framework, variable and CDRs partition the variable domain', () => {
    const v = sel('ab(H):variable').atoms.size;
    expect(v).toBe(sel('ab(H):cdrs').atoms.size + sel('ab(H):framework').atoms.size);
    expect(spell(L, sel('ab(H):variable').atoms)).toMatch(/^EVQLVESGGG.*WGQGTLVTVSS$/);
  });

  it('paratope and epitope equal a brute-force contact search against the antigen', () => {
    const idx = (f: (i: number) => boolean) => { const o: number[] = []; for (let i = 0; i < L.table.n; i++) if (f(i)) o.push(i); return o; };
    const ab = idx((i) => L.table.asym[i] === 'A' || L.table.asym[i] === 'B');
    const ag = idx((i) => L.table.asym[i] === 'C' && L.table.kind[i] === 'polymer');
    expect(sel('ab:paratope').atoms).toEqual(byresOf(L, near(L, ab, ag)));
    expect(sel('ab:epitope').atoms).toEqual(byresOf(L, near(L, ag, ab)));
    expect(sel('ab(H):paratope').atoms.size).toBeLessThan(sel('ab:paratope').atoms.size);
    // biology check: most of the paratope is CDR (trastuzumab binds HER2 domain IV through its CDRs)
    const inCdr = [...sel('ab:paratope').atoms].filter((i) => sel('ab:cdrs').atoms.has(i)).length;
    expect(inCdr / sel('ab:paratope').atoms.size).toBeGreaterThan(0.5);
  });

  it('explain themselves when they cannot resolve', () => {
    expect(sel('ab(X):cdr3').issues[0]!.message).toMatch(/no antibody chain matches "X"/);
    expect(sel('ab:cdr9').issues[0]!.message).toMatch(/Unknown antibody part "cdr9"/);
    const noKabat = resolveSelection('ab:cdr1[Kabat]', ctxFor(L, { antibodies: [{ ...chains[0]!, regions: { imgt: chains[0]!.regions.imgt! } }] }));
    expect(noKabat.issues[0]!.message).toMatch(/KABAT numbering of chain B is not loaded/);
    expect(resolveSelection('ab:paratope', ctxFor(L, { antibodies: [{ ...chains[0]!, asym: 'B' }, { ...chains[1]!, asym: 'A' }, { ...chains[0]!, asym: 'C', authChain: 'C' }] })).issues[0]!.message).toMatch(/no antigen chain/);
  });

  it('parse: the ab(H):CDR3[IMGT] form from the spec', () => {
    expect(parseSelection('ab(H):CDR3[IMGT]')).toMatchObject({ type: 'term', ns: 'ab', nsArgs: ['H'], name: 'cdr3', qualifier: 'IMGT' });
    expect(AtomSelector).toBeDefined();
  });
});
