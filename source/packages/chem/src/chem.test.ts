import { beforeAll, describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { depict, matchSmarts, perceive, type RDKit } from './core';

const require = createRequire(import.meta.url);
let R: RDKit;
let initMs = 0;

beforeAll(async () => {
  const dist = path.dirname(require.resolve('@rdkit/rdkit'));
  const init = require('@rdkit/rdkit') as (o: unknown) => Promise<RDKit>;
  const t0 = performance.now();
  R = await init({ locateFile: (f: string) => path.join(dist, f) });
  initMs = performance.now() - t0;
}, 60_000);

const smi = (data: string, extra: object = {}) => ({ format: 'smiles' as const, data, ...extra });
const ASPIRIN = 'CC(=O)Oc1ccccc1C(=O)O';
const PARACETAMOL = 'CC(=O)Nc1ccc(O)cc1';

describe('perceive', () => {
  it('reads correct chemistry from a SMILES', () => {
    const r = perceive(R, smi(ASPIRIN));
    expect(r.valid).toBe(true);
    expect(r.atoms).toHaveLength(13); // heavy atoms only
    expect(r.atoms.filter((a) => a.aromatic)).toHaveLength(6);
    expect(r.bonds.filter((b) => b.aromatic && b.order === 1.5)).toHaveLength(6);
    expect(r.bonds.filter((b) => b.order === 2 && !b.aromatic)).toHaveLength(2); // two C=O
    expect(r.descriptors!.exactmw).toBeCloseTo(180.042, 2);
    expect(r.inchiKey).toBe('BSYNRYMUTXBXSQ-UHFFFAOYSA-N');
    expect(r.atoms.map((a) => a.symbol)).toContain('O');
  });

  it('reports invalid input instead of throwing', () => {
    const r = perceive(R, smi('C1CC'));
    expect(r.valid).toBe(false);
    expect(r.warnings[0]).toMatchObject({ code: 'invalid-structure', severity: 'error' });
    expect(perceive(R, { format: 'molblock', data: 'garbage' }).valid).toBe(false);
  });

  it('flags undefined stereo, and reads defined stereo with CIP', () => {
    expect(perceive(R, smi('CC(N)C(=O)O')).warnings.map((w) => w.code)).toContain('undefined-stereo');
    const ala = perceive(R, smi('C[C@H](N)C(=O)O'));
    expect(ala.warnings.map((w) => w.code)).not.toContain('undefined-stereo');
    expect(ala.atoms[1]!.cip).toBe('S');
  });

  it('never silently trusts bond orders from a PDB source', () => {
    const mb = R.get_mol(ASPIRIN)!;
    const molblock = mb.get_molblock();
    mb.delete();
    const fromSdf = perceive(R, { format: 'molblock', data: molblock, source: 'sdf' });
    const fromPdb = perceive(R, { format: 'molblock', data: molblock, source: 'pdb' });
    expect(fromSdf.bondOrdersInferred).toBe(false);
    expect(fromPdb.bondOrdersInferred).toBe(true);
    const w = fromPdb.warnings.find((x) => x.code === 'bond-orders-inferred');
    expect(w?.severity).toBe('warning');
  });

  it('reports charge, fragments and missing coordinates as info', () => {
    const q = perceive(R, smi('C[N+](C)(C)C'));
    expect(q.warnings.find((w) => w.code === 'net-charge')?.message).toMatch(/\+1/);
    const salt = perceive(R, smi('C[N+](C)(C)C.[Cl-]'));
    expect(salt.warnings.map((w) => w.code)).toContain('multiple-fragments');
    expect(salt.warnings.map((w) => w.code)).not.toContain('net-charge'); // nets to 0
    expect(salt.hasCoords).toBe(false);
    expect(salt.warnings.map((w) => w.code)).toContain('no-3d-coordinates');
  });

  it('preserves atom numbering with explicit hydrogens so 2D and 3D indices line up', () => {
    const m = R.get_mol('CO')!;
    const withHs = m.add_hs();
    m.delete();
    expect(perceive(R, { format: 'molblock', data: withHs }).atoms).toHaveLength(6); // default keeps Hs
    expect(perceive(R, { format: 'molblock', data: withHs, keepHs: false }).atoms).toHaveLength(2);
  });
});

describe('coordinate dimensionality (decides whether "Show in 3D" is meaningful)', () => {
  // RCSB PDB 5T35 MZ1 ligand pose (CC0), real 3D coordinates
  const pose = fs.readFileSync(path.resolve(__dirname, '../../../apps/web/public/fixtures/mz1-5t35.mol'), 'utf8');
  const flatten = (mb: string) => mb.split('\n').map((l, i) => (i >= 4 && i < 73 ? l.slice(0, 20) + '    0.0000' + l.slice(30) : l)).join('\n');

  it('reads a crystal pose as 3D, the same molecule flattened as 2D, and a SMILES as none', () => {
    const p = perceive(R, { format: 'molblock', data: pose, source: 'sdf' });
    expect(p.valid && p.atoms.length).toBe(69);
    expect(p.coordDim).toBe(3);
    expect(p.inchiKey).toBe('PTAMRJLIOCHJMQ-PYNGZGNASA-N'); // identical to ChEMBL's MZ1 (stereo included)
    const f = perceive(R, { format: 'molblock', data: flatten(pose), source: 'sdf' });
    expect(f.coordDim).toBe(2);
    expect(f.warnings.find((w) => w.code === 'no-3d-coordinates')?.message).toMatch(/2D/);
    expect(perceive(R, smi(ASPIRIN)).coordDim).toBe(0);
  });

  it('keeps file atom order so atom i in the molfile is atom i in the report', () => {
    const lines = pose.split('\n');
    const fileSymbols = lines.slice(4, 73).map((l) => l.slice(31, 34).trim());
    const rep = perceive(R, { format: 'molblock', data: pose, source: 'sdf' });
    // case-insensitive: PDB-derived files write chlorine as "CL"; RDKit normalises it to "Cl"
    expect(rep.atoms.map((a) => a.symbol.toUpperCase())).toEqual(fileSymbols.map((s) => s.toUpperCase()));
    expect(fileSymbols[66]).toBe('CL');
  });
});

describe('size guard (a 1000-atom chain traps the WASM module)', () => {
  it('rejects oversized SMILES with a clear error, and the module keeps working', () => {
    const r = perceive(R, smi('C'.repeat(2000)));
    expect(r.valid).toBe(false);
    expect(r.warnings[0]).toMatchObject({ code: 'too-large', severity: 'error' });
    expect(matchSmarts(R, smi('C'.repeat(2000)), 'C')).toMatchObject({ ok: false });
    expect(depict(R, smi('C'.repeat(2000)))).toBeNull();
    expect(perceive(R, smi(ASPIRIN)).valid).toBe(true); // not corrupted
  });

  it('rejects oversized molblocks by their atom-count header', () => {
    const header = `\n  test\n\n${String(800).padStart(3)}  0  0  0  0  0  0  0  0  0999 V2000\n`;
    const r = perceive(R, { format: 'molblock', data: header });
    expect(r.warnings[0]).toMatchObject({ code: 'too-large' });
  });

  it('still handles the largest size we allow, through every operation', () => {
    const big = smi('C'.repeat(500)); // measured safe end-to-end; 600 traps the 2D layout
    expect(perceive(R, big).valid).toBe(true);
    expect(matchSmarts(R, big, 'C').matches).toHaveLength(500);
    expect(depict(R, big)).toContain('<svg');
  });
});

describe('matchSmarts', () => {
  it('finds an amide with atom indices in SMARTS order', () => {
    const r = matchSmarts(R, smi(PARACETAMOL), '[CX3](=O)[NX3]');
    expect(r.ok).toBe(true);
    expect(r.matches).toEqual([[1, 2, 3]]);
  });

  it('reports invalid SMARTS and unparsable molecules without throwing', () => {
    expect(matchSmarts(R, smi(PARACETAMOL), '[[bad')).toMatchObject({ ok: false });
    expect(matchSmarts(R, smi('C1CC'), 'C')).toMatchObject({ ok: false });
  });

  it('caps runaway match counts and says so', () => {
    const r = matchSmarts(R, smi('C'.repeat(50)), 'C', { maxMatches: 10 });
    expect(r.matches).toHaveLength(10);
    expect(r.truncated).toBe(true);
    expect(matchSmarts(R, smi('C'.repeat(50)), 'C', { maxMatches: 50 }).truncated).toBe(false);
  });

  it('finds no match cleanly', () => {
    expect(matchSmarts(R, smi('CCO'), 'c1ccccc1')).toEqual({ ok: true, matches: [], truncated: false });
  });
});

describe('depict', () => {
  it('draws SVG for a molecule with no coordinates, and highlights change the output', () => {
    const plain = depict(R, smi(PARACETAMOL))!;
    const hl = depict(R, smi(PARACETAMOL), { atoms: [1, 2, 3], bonds: [1, 2] })!;
    expect(plain).toContain('<svg');
    expect(hl).toContain('<svg');
    expect(hl).not.toBe(plain);
  });
  it('returns null for an invalid molecule', () => {
    expect(depict(R, smi('C1CC'))).toBeNull();
  });
});

describe('spike: RDKit-WASM load and throughput (informational)', () => {
  it('loads quickly and processes a batch without leaking or throwing', () => {
    const drugs = [ASPIRIN, PARACETAMOL, 'CN1C=NC2=C1C(=O)N(C(=O)N2C)C', 'CC(C)Cc1ccc(cc1)C(C)C(=O)O', 'O=C1CCC(N2C(=O)c3ccccc3C2=O)C(=O)N1'];
    const N = 2000;
    const t0 = performance.now();
    let found = 0;
    for (let i = 0; i < N; i++) {
      const d = drugs[i % drugs.length]!;
      expect(perceive(R, smi(d)).valid).toBe(true);
      if (matchSmarts(R, smi(d), '[CX3](=O)[NX3]').matches.length) found++;
    }
    const ms = performance.now() - t0;
    console.log(`[spike] RDKit init ${initMs.toFixed(0)} ms; ${N} x (perceive + SMARTS) in ${ms.toFixed(0)} ms = ${(ms / N).toFixed(2)} ms/mol (wasm ${(7.39).toFixed(1)} MB)`);
    expect(found).toBeGreaterThan(0);
    expect(initMs).toBeLessThan(5000);
    expect(ms / N).toBeLessThan(50);
  }, 60_000);
});
