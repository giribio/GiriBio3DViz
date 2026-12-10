import { beforeAll, describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import path from 'node:path';
import { matchSmarts, perceive, type RDKit } from './core';
import { splitConjugate, type ConjugateSplit } from './conjugate';
import { CONJUGATES } from './conjugate-fixtures';
import { CONTROLS, PROTACS } from './protac-fixtures';

const require = createRequire(import.meta.url);
let R: RDKit;
beforeAll(async () => {
  const dist = path.dirname(require.resolve('@rdkit/rdkit'));
  R = await (require('@rdkit/rdkit') as (o: unknown) => Promise<RDKit>)({ locateFile: (f: string) => path.join(dist, f) });
}, 60_000);

const split = (smiles: string) => {
  const input = { format: 'smiles' as const, data: smiles };
  const mol = perceive(R, input);
  return { mol, r: splitConjugate(mol, (s) => matchSmarts(R, input, s).matches) };
};
const fx = (chembl: string) => CONJUGATES.find((c) => c.chembl === chembl)!;
const part = (r: ConjugateSplit, role: string, label?: string) => r.parts.filter((p) => p.role === role && (!label || p.label === label));
const size = (r: ConjugateSplit, role: string) => part(r, role).reduce((n, p) => n + p.atoms.length, 0);

describe('ADC drug-linkers and payloads from ChEMBL', () => {
  it('every part set partitions the molecule: each atom in exactly one part', () => {
    for (const c of CONJUGATES) {
      const { mol, r } = split(c.smiles);
      const all = r.parts.flatMap((p) => p.atoms);
      expect(new Set(all).size, c.name).toBe(all.length);
      expect(all.length, c.name).toBe(mol.atoms.length);
    }
  });

  it('finds the published payload family of every compound, and none of the controls or PROTACs has one', () => {
    for (const c of CONJUGATES) expect(split(c.smiles).r.payload?.family, c.name).toBe(c.family);
    for (const [name, c] of Object.entries(CONTROLS)) expect(split(c.smiles).r.status, name).toBe('no-payload');
    for (const p of PROTACS) expect(split(p.smiles).r.status, p.name).toBe('no-payload');
  });

  it('free payloads are payload-only and wholly payload (two auristatin analogues 52 and 53, exatecan 32, maytansine 48 heavy atoms)', () => {
    for (const [id, n] of [['CHEMBL4082989', 52], ['CHEMBL5184029', 53], ['CHEMBL1614650', 32], ['CHEMBL292702', 48], ['CHEMBL65', 26], ['CHEMBL2074578', 30]] as const) {
      const { r } = split(fx(id).smiles);
      expect(r.status, fx(id).name).toBe('payload-only');
      expect(size(r, 'payload'), fx(id).name).toBe(n);
      expect(r.parts).toHaveLength(1);
    }
  });

  it('vedotin (MC-VC-PAB-MMAE): the payload is MMAE (C39H67N5O7, 51 heavy atoms); handle, val-cit and PAB are named', () => {
    const { r } = split(fx('CHEMBL4594216').smiles);
    expect(r.status).toBe('ok');
    expect(size(r, 'payload')).toBe(51); // MMAE is C39H67N5O7: 39 + 5 + 7 heavy atoms
    expect(part(r, 'handle').map((p) => p.label)).toEqual(['succinimide']);
    expect(part(r, 'handle')[0]!.atoms).toHaveLength(7); // the five ring atoms and two carbonyl O
    expect(part(r, 'cleavable').map((p) => p.label).sort()).toEqual(['PAB carbamate', 'val-cit']);
    expect(size(r, 'spacer')).toBeGreaterThan(5); // the caproyl chain
  });

  it('mafodotin (MC-MMAF) has a maleimide and a spacer but no cleavable trigger; its payload is MMAF (C39H65N5O8, 52 heavy atoms)', () => {
    const { r } = split(fx('CHEMBL2107813').smiles);
    expect(r.status).toBe('ok');
    expect(size(r, 'payload')).toBe(52); // MMAF is C39H65N5O8: 39 + 5 + 8 heavy atoms
    expect(part(r, 'handle').map((p) => p.label)).toEqual(['maleimide']);
    expect(part(r, 'cleavable')).toHaveLength(0);
  });

  it('deruxtecan: the payload is exatecan (32), GGFG and the aminal are triggers, succinimide is the handle', () => {
    const { r } = split(fx('CHEMBL4594266').smiles);
    expect(r.status).toBe('ok');
    expect(size(r, 'payload')).toBe(32); // = free exatecan; the glycolyl acyl that links it is spacer
    expect(part(r, 'cleavable').map((p) => p.label).sort()).toEqual(['GGFG', 'aminal']);
    expect(part(r, 'handle').map((p) => p.label)).toEqual(['succinimide']);
  });

  it('mertansine (DM1): maytansinoid payload (45 = maytansine without its acetyl), the thiol is the handle, the acyl chain is spacer', () => {
    const { r } = split(fx('CHEMBL4802230').smiles);
    expect(r.status).toBe('ok');
    expect(size(r, 'payload')).toBe(45);
    expect(part(r, 'handle').map((p) => p.label)).toEqual(['thiol']);
    expect(part(r, 'handle')[0]!.atoms).toHaveLength(1); // the sulfur
    expect(size(r, 'spacer')).toBe(4); // C(=O) CH2 CH2 and the carbonyl O
  });

  it('soravtansine (sulfo-SPDB-DM4): same 45-atom payload, the disulfide is the trigger, the rest is spacer', () => {
    const { r } = split(fx('CHEMBL3545310').smiles);
    expect(r.status).toBe('ok');
    expect(size(r, 'payload')).toBe(45);
    expect(part(r, 'cleavable').map((p) => p.label)).toEqual(['disulfide']);
    expect(part(r, 'cleavable')[0]!.atoms).toHaveLength(2); // the two sulfur atoms
    expect(part(r, 'handle')).toHaveLength(0);
    expect(size(r, 'spacer')).toBe(17); // acyl C(=O), CH2CH2, C(CH3)2 on one side; CH2CH2CH(COOH)SO3H on the other
  });

  it('calicheamicin keeps its trisulfide inside the payload (a natural product, not a linker)', () => {
    const { r, mol } = split(fx('CHEMBL2158306').smiles);
    expect(r.status).toBe('payload-only');
    expect(size(r, 'payload')).toBe(mol.atoms.length);
  });

  it('says why when there is no known payload, and still mentions a handle it did see', () => {
    const r = split('O=C1C=CC(=O)N1CCCCCC(=O)NCc1ccccc1').r;
    expect(r.status).toBe('no-payload');
    expect(r.notes.join(' ')).toMatch(/conjugation handle \(maleimide\).*no known payload/);
    expect(split('not a smiles(').r.status).toBe('no-payload');
  });
});
