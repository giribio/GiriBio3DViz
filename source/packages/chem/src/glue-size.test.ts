import { beforeAll, describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { RDKit } from './core';
import { analyzeMolecule } from './analyze';
import { MIN_PROTAC_HEAVY_ATOMS } from './protac';
import { PROTACS } from './protac-fixtures';

const require = createRequire(import.meta.url);
let R: RDKit;
beforeAll(async () => {
  const dist = path.dirname(require.resolve('@rdkit/rdkit'));
  R = await (require('@rdkit/rdkit') as (o: unknown) => Promise<RDKit>)({ locateFile: (f: string) => path.join(dist, f) });
}, 60_000);

const run = (smiles: string) => analyzeMolecule(R, { input: { format: 'smiles', data: smiles } });

describe('glue-sized CRBN ligands are not split as PROTACs', () => {
  // SMILES written from the PDB chemical component names (CC-885 = ligand 85C in PDB 5HXB); GSPT1 glues, not degraders with linkers
  const GLUES: [string, string][] = [
    ['CC-885', 'O=C1CCC(N2Cc3ccc(CNC(=O)Nc4ccc(C)c(Cl)c4)cc3C2=O)C(=O)N1'],
    ['CC-90009', 'O=C1CCC(N2Cc3c(cccc3OCc3ccc(CN4CCCC4)cc3)C2=O)C(=O)N1'],
  ];
  for (const [name, smiles] of GLUES) {
    it(`${name}: recognised as a CRBN ligand, kept whole, with the reason`, () => {
      const r = run(smiles);
      expect(r.mol.atoms.length).toBeLessThan(MIN_PROTAC_HEAVY_ATOMS);
      expect(r.split.status).toBe('e3-binder-only');
      expect(r.split.e3?.family).toBe('CRBN');
      expect(r.split.parts.map((p) => p.role)).toEqual(['e3-ligand']);
      expect(r.split.notes.join(' ')).toMatch(/too small to be a PROTAC/);
    });
  }

  it('every real degrader in the fixtures is still split (all have 53 or more heavy atoms)', () => {
    for (const p of PROTACS) {
      const r = run(p.smiles);
      expect(r.mol.atoms.length, p.name).toBeGreaterThanOrEqual(MIN_PROTAC_HEAVY_ATOMS);
      expect(r.split.status, p.name).toBe('ok');
    }
  });
});
