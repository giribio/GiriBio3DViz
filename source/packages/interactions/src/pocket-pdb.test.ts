import { describe, expect, it } from 'vitest';
import path from 'node:path';
import { writeFileSync, mkdirSync } from 'node:fs';
import { loadTable } from '../../select/src/test-table';
import { pocketPdb } from './pocket-pdb';

const fixtures = path.resolve(__dirname, '../../../tests/fixtures');

describe('pocketPdb (1CBS, retinoic acid)', async () => {
  const L = await loadTable(path.join(fixtures, '1cbs.bcif'));
  const t = L.table;
  const lig = [...Array(t.n).keys()].filter((i) => t.kind[i] === 'ligand' && t.resName[i] === 'REA');
  const r = pocketPdb(t, lig, 12);

  it('writes fixed-width ATOM records with whole residues, no ligand and no water', () => {
    const lines = r.pdb.trim().split('\n');
    expect(lines.at(-1)).toBe('END');
    const atoms = lines.filter((l) => l.startsWith('ATOM'));
    expect(atoms.length).toBe(r.atoms);
    expect(atoms.every((l) => l.length >= 78)).toBe(true);
    expect(atoms.some((l) => l.slice(17, 20) === 'REA' || l.slice(17, 20) === 'HOH')).toBe(false);
    expect(r.residues).toBeGreaterThan(20);
    expect(r.residues).toBeLessThan(130); // a pocket, not the whole 137-residue chain plus copies
  });

  it('reads back to the same coordinates, element and residue of the first atom', () => {
    const first = r.pdb.split('\n')[0]!;
    expect(parseFloat(first.slice(30, 38))).toBeCloseTo(t.x[[...Array(t.n).keys()].find((i) => t.kind[i] === 'polymer' && `${t.resName[i]}` === first.slice(17, 20).trim() && Math.abs(t.x[i]! - parseFloat(first.slice(30, 38))) < 1e-3)!]!, 2);
    expect(first.slice(76, 78).trim().length).toBeGreaterThan(0);
  });

  it('a larger radius never gives fewer atoms', () => {
    expect(pocketPdb(t, lig, 20).atoms).toBeGreaterThanOrEqual(r.atoms);
    expect(pocketPdb(t, lig, 4).atoms).toBeLessThan(r.atoms);
  });

  it('dumps a pocket for the Python side tests when asked', () => {
    if (!process.env.VIZU_DUMP_POCKET) return;
    mkdirSync(process.env.VIZU_DUMP_POCKET, { recursive: true });
    writeFileSync(path.join(process.env.VIZU_DUMP_POCKET, '1cbs-pocket.pdb'), pocketPdb(t, lig, 20).pdb);
    const het = lig.map((i, n) => `HETATM${String(n + 1).padStart(5)} ${t.atomName[i]!.padEnd(4)} REA L   1    ${t.x[i]!.toFixed(3).padStart(8)}${t.y[i]!.toFixed(3).padStart(8)}${t.z[i]!.toFixed(3).padStart(8)}  1.00  0.00          ${t.element[i]!.padStart(2)}`);
    writeFileSync(path.join(process.env.VIZU_DUMP_POCKET, '1cbs-rea.pdb'), het.join('\n') + '\nEND\n');
  });
});
