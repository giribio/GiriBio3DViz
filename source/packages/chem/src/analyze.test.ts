import { beforeAll, describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { RDKit } from './core';
import { analyzeMolecule } from './analyze';
import { CONTROLS, PROTACS } from './protac-fixtures';

const require = createRequire(import.meta.url);
let R: RDKit;
beforeAll(async () => {
  const dist = path.dirname(require.resolve('@rdkit/rdkit'));
  R = await (require('@rdkit/rdkit') as (o: unknown) => Promise<RDKit>)({ locateFile: (f: string) => path.join(dist, f) });
}, 60_000);

const smi = (name: string) => ({ format: 'smiles' as const, data: PROTACS.find((p) => p.name === name)!.smiles });

describe('analyzeMolecule (the molecule panel round trip)', () => {
  it('splits, depicts with one colour per part, in a single call', () => {
    const r = analyzeMolecule(R, { input: smi('dBET6') });
    expect(r.mol.valid).toBe(true);
    expect(r.split.status).toBe('ok');
    const svg = r.svg!.toUpperCase();
    // Okabe-Ito colours for e3-ligand (blue), linker (orange), warhead (green)
    for (const hex of ['#0072B2', '#E69F00', '#009E73']) expect(svg, hex).toContain(hex);
  });

  it('resolves a selection and outlines it in a different colour', () => {
    const base = analyzeMolecule(R, { input: smi('dBET6') });
    const r = analyzeMolecule(R, { input: smi('dBET6'), selection: 'protac:linker and smarts("[CX3](=O)[NX3]")' });
    expect(r.selection?.ok).toBe(true);
    expect(r.selection!.atoms.length).toBeGreaterThan(0);
    expect(r.selection!.canonical).toBe('protac:linker and smarts("[CX3](=O)[NX3]")');
    expect(r.svg!.toUpperCase()).toContain('#CC79A7'); // selection colour (reddish purple)
    expect(base.svg!.toUpperCase()).not.toContain('#CC79A7');
  });

  it('reports a bad selection without losing the depiction', () => {
    const r = analyzeMolecule(R, { input: smi('MZ1'), selection: 'protac:linker and (' });
    expect(r.selection?.ok).toBe(false);
    expect(r.selection!.issues[0]!.pos).toBeDefined();
    expect(r.svg).toContain('<svg');
  });

  it('still depicts non-PROTACs (uncoloured) and says why there are no parts', () => {
    const r = analyzeMolecule(R, { input: { format: 'smiles', data: CONTROLS.imatinib.smiles }, selection: 'protac:linker' });
    expect(r.split.status).toBe('no-e3');
    expect(r.svg).toContain('<svg');
    expect(r.selection?.ok).toBe(false);
    expect(r.selection!.issues[0]!.message).toMatch(/no-e3/);
  });

  it('returns no SVG and a clear warning for an invalid molecule', () => {
    const r = analyzeMolecule(R, { input: { format: 'smiles', data: 'C1CC' }, selection: 'all' });
    expect(r.mol.valid).toBe(false);
    expect(r.svg).toBeNull();
    expect(r.selection).toBeUndefined();
  });
});
