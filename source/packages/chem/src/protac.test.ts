import { beforeAll, describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import path from 'node:path';
import { matchSmarts, perceive, type RDKit } from './core';
import { splitProtac, type ProtacSplit } from './protac';
// (PROTACS / CONTROLS come from ./protac-fixtures: structures retrieved from ChEMBL)
import { CONTROLS, PROTACS } from './protac-fixtures';

const require = createRequire(import.meta.url);
let R: RDKit;
beforeAll(async () => {
  const dist = path.dirname(require.resolve('@rdkit/rdkit'));
  R = await (require('@rdkit/rdkit') as (o: unknown) => Promise<RDKit>)({ locateFile: (f: string) => path.join(dist, f) });
}, 60_000);

const split = (smiles: string): { s: ProtacSplit; symbols: (role: string) => string } => {
  const input = { format: 'smiles' as const, data: smiles };
  const mol = perceive(R, input);
  const s = splitProtac(mol, (sm) => matchSmarts(R, input, sm).matches);
  const symbols = (role: string) => (s.parts.find((p) => p.role === role)?.atoms ?? []).map((a) => mol.atoms[a]!.symbol).join('');
  return { s, symbols };
};
const sizes = (s: ProtacSplit) => Object.fromEntries(s.parts.map((p) => [p.role, p.atoms.length]));

describe('PROTAC splitter on real ChEMBL degraders', () => {
  it('recognises the recruited E3 ligase for every degrader', () => {
    for (const p of PROTACS) {
      const { s } = split(p.smiles);
      expect(s.status, p.name).toBe('ok');
      expect(s.e3?.family, p.name).toBe(p.e3);
    }
  });

  it('parts are disjoint and cover every heavy atom exactly once', () => {
    for (const p of PROTACS) {
      const mol = perceive(R, { format: 'smiles', data: p.smiles });
      const { s } = split(p.smiles);
      const all = s.parts.flatMap((x) => x.atoms);
      expect(new Set(all).size, p.name).toBe(all.length);
      expect(all.length, p.name).toBe(mol.atoms.length);
    }
  });

  it('every exit vector is a real bond between the named parts', () => {
    for (const p of PROTACS) {
      const mol = perceive(R, { format: 'smiles', data: p.smiles });
      const { s } = split(p.smiles);
      const role = new Map<number, string>();
      s.parts.forEach((x) => x.atoms.forEach((a) => role.set(a, x.role)));
      for (const v of s.exitVectors) {
        expect(mol.bonds.some((b) => (b.a === v.from && b.b === v.to) || (b.a === v.to && b.b === v.from)), `${p.name} ${v.between}`).toBe(true);
        expect(role.get(v.from), p.name).toBe(v.between[0]);
        expect(role.get(v.to), p.name).toBe(v.between[1]);
      }
    }
  });

  // Hand-annotated expectations. Derived by reading the ChEMBL SMILES and counting atoms;
  // they pin the splitter's *convention*, they are not independent ground truth.
  it('dBET6: CRBN phthalimide, 17-atom linker (O-CH2-CO-NH-(CH2)8-NH-CO-CH2), JQ1 warhead', () => {
    const { s } = split(PROTACS.find((p) => p.name === 'dBET6')!.smiles);
    expect(s.linker!.heavyAtoms).toBe(17);
    expect(s.linker!.classification).toBe('alkyl');
    expect(s.linker!.hasRing).toBe(false);
    const jq1 = matchSmarts(R, { format: 'smiles', data: PROTACS.find((p) => p.name === 'dBET6')!.smiles }, 'Cc1sc2c(c1C)C(c1ccc(Cl)cc1)=N[#6]c1nnc(C)n1-2').matches[0]!;
    const wh = new Set(s.parts.find((p) => p.role === 'warhead')!.atoms);
    expect(jq1.every((a) => wh.has(a)), 'whole JQ1 core inside the warhead').toBe(true);
    expect(s.confidence).toBeGreaterThanOrEqual(0.8); // unambiguous cut
  });

  it('MZ1: VHL ligand, PEG3 linker of 16 heavy atoms, JQ1 warhead', () => {
    const smiles = PROTACS.find((p) => p.name === 'MZ1')!.smiles;
    const { s } = split(smiles);
    expect(s.e3?.family).toBe('VHL');
    expect(s.linker!.heavyAtoms).toBe(16); // C(=O)CH2 O (CH2CH2O)x2 CH2CH2 NH C(=O) CH2, with both carbonyl O
    expect(s.linker!.classification).toBe('peg');
    const jq1 = matchSmarts(R, { format: 'smiles', data: smiles }, 'Cc1sc2c(c1C)C(c1ccc(Cl)cc1)=N[#6]c1nnc(C)n1-2').matches[0]!;
    const wh = new Set(s.parts.find((p) => p.role === 'warhead')!.atoms);
    expect(jq1.every((a) => wh.has(a))).toBe(true);
  });

  it('ACBI1: the fluorocyclopropyl on the VHL ligand is an E3 cap, not linker', () => {
    const { s } = split(PROTACS.find((p) => p.name === 'ACBI1')!.smiles);
    expect(s.parts.map((p) => p.role)).toContain('e3-cap');
    expect(sizes(s)['e3-cap']).toBe(6); // C(=O) + O + C(F) + 2 CH2 + F: the whole fluorocyclopropanecarbonyl
  });

  it('flags the bare-benzene cut as ambiguous and offers alternatives (ACBI1, ARV-471)', () => {
    for (const name of ['ACBI1', 'ARV-471 (vepdegestrant)']) {
      const { s } = split(PROTACS.find((p) => p.name === name)!.smiles);
      expect(s.confidence, name).toBeLessThanOrEqual(0.5);
      expect(s.alternatives.length, name).toBeGreaterThan(0);
      expect(s.notes.join(' '), name).toMatch(/ambiguous/);
    }
  });

  it('keeps ring-containing linkers as cyclic (ARV-110 piperazine/piperidine)', () => {
    const { s } = split(PROTACS.find((p) => p.name === 'ARV-110 (bavdegalutamide)')!.smiles);
    expect(s.linker!.hasRing).toBe(true);
    expect(s.linker!.classification).toBe('cyclic');
  });

  it('KT-474: N-methyl on the benzimidazolone stays with the CRBN ligand', () => {
    const { s, symbols } = split(PROTACS.find((p) => p.name === 'KT-474')!.smiles);
    expect(s.e3?.family).toBe('CRBN');
    // glutarimide (7) + benzimidazolone ring system (bicycle 9 + =O) + N-CH3 + glutarimide =O's
    expect(symbols('e3-ligand').split('C').length).toBeGreaterThan(5);
  });
});

describe('pattern revisions driven by PROTAC-8K misses (synthetic structures, not from any database)', () => {
  // 3-phenylpiperidine-2,6-dione ("phenyl-glutarimide") - amide chain - JQ1-acid-like amide.
  const PHENYL_GLUTARIMIDE_PROTAC =
    'O=C1CCC(c2ccc(OCCCCCCNC(=O)C[C@@H]3N=C(c4ccc(Cl)cc4)c4c(sc(C)c4C)-n4c(C)nnc34)cc2)C(=O)N1';
  // Hydroxyproline amide with an alpha-methylbenzylamide (no thiazole) - chain - same JQ1-type warhead.
  const GENERIC_VHL_PROTAC =
    'C[C@H](NC(=O)[C@@H]1C[C@@H](O)CN1C(=O)[C@@H](NC(=O)CCCCCCNC(=O)C[C@@H]2N=C(c3ccc(Cl)cc3)c3c(sc(C)c3C)-n3c(C)nnc32)C(C)(C)C)c1ccc(Cl)cc1';

  it('recognises a phenyl-glutarimide (carbon at the glutarimide 3-position) as CRBN', () => {
    const { s } = split(PHENYL_GLUTARIMIDE_PROTAC);
    expect(s.status).toBe('ok');
    expect(s.e3?.family).toBe('CRBN');
    expect(s.confidence).toBeGreaterThanOrEqual(0.8);
  });

  it('recognises a VHL ligand lacking the thiazole via the generic core, with a lower confidence and a note', () => {
    const { s } = split(GENERIC_VHL_PROTAC);
    expect(s.status).toBe('ok');
    expect(s.e3?.family).toBe('VHL');
    expect(s.e3?.pattern).toMatch(/generic/);
    expect(s.notes.join(' ')).toMatch(/generic VHL core/);
    expect(s.confidence).toBeLessThan(0.9);
    // the benzylamide aryl is a dead-end on the E3 ligand, so it is a cap, not warhead or linker
    expect(s.parts.map((p) => p.role)).toContain('e3-cap');
  });

  it('does not double-count the generic VHL core when the specific VH032 pattern also matches (MZ1)', () => {
    const { s } = split(PROTACS.find((p) => p.name === 'MZ1')!.smiles);
    expect(s.e3?.pattern).toMatch(/VH032/);
    expect(s.confidence).toBeGreaterThanOrEqual(0.8);
  });
});

describe('absorbSaturatedRings option (on by default)', () => {
  const run = (smiles: string, o = {}) => {
    const input = { format: 'smiles' as const, data: smiles };
    const mol = perceive(R, input);
    return { mol, s: splitProtac(mol, (sm) => matchSmarts(R, input, sm).matches, o) };
  };

  it('is the default: omitting the option equals absorbSaturatedRings: true', () => {
    const smiles = PROTACS.find((p) => p.name === 'ARV-110 (bavdegalutamide)')!.smiles;
    expect(run(smiles).s.parts).toEqual(run(smiles, { absorbSaturatedRings: true }).s.parts);
    expect(run(smiles).s.parts).not.toEqual(run(smiles, { absorbSaturatedRings: false }).s.parts);
  });

  it('moves a saturated ring bonded to the aromatic core into the warhead and keeps the partition valid (ARV-110)', () => {
    const smiles = PROTACS.find((p) => p.name === 'ARV-110 (bavdegalutamide)')!.smiles;
    const off = run(smiles, { absorbSaturatedRings: false }).s;
    const { mol, s: on } = run(smiles);
    expect(on.linker!.heavyAtoms).toBeLessThan(off.linker!.heavyAtoms);
    expect(on.parts.find((p) => p.role === 'warhead')!.atoms.length).toBeGreaterThan(off.parts.find((p) => p.role === 'warhead')!.atoms.length);
    const all = on.parts.flatMap((p) => p.atoms);
    expect(new Set(all).size).toBe(all.length);
    expect(all.length).toBe(mol.atoms.length);
    expect(on.notes.join(' ')).toMatch(/Saturated ring/);
  });

  it('changes nothing when no saturated ring touches the warhead (dBET6)', () => {
    const smiles = PROTACS.find((p) => p.name === 'dBET6')!.smiles;
    expect(run(smiles).s.parts).toEqual(run(smiles, { absorbSaturatedRings: false }).s.parts);
  });
});

describe('PROTAC splitter on non-degraders (must not over-claim)', () => {
  it('thalidomide, pomalidomide, lenalidomide are E3 binders only', () => {
    for (const k of ['thalidomide', 'pomalidomide', 'lenalidomide'] as const) {
      const { s } = split(CONTROLS[k].smiles);
      expect(s.status, k).toBe('e3-binder-only');
      expect(s.e3?.family, k).toBe('CRBN');
      expect(s.confidence, k).toBe(0);
    }
  });

  it('JQ1 and imatinib have no E3 ligand', () => {
    for (const k of ['jq1', 'imatinib'] as const) {
      expect(split(CONTROLS[k].smiles).s.status, k).toBe('no-e3');
    }
  });

  it('an invalid molecule is reported, not thrown', () => {
    const mol = perceive(R, { format: 'smiles', data: 'C1CC' });
    expect(splitProtac(mol, () => []).status).toBe('unresolved');
  });
});
