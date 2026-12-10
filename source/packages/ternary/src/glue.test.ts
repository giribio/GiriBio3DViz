import { describe, expect, it } from 'vitest';
import path from 'node:path';
import { loadTable } from '../../select/src/test-table';
import { assignGlueRoles } from './glue';
import type { AtomRec } from './index';

const fixtures = path.resolve(__dirname, '../../../tests/fixtures');

async function setup(file: string, ligandComp: string, ligandAsym?: string) {
  const L = await loadTable(path.join(fixtures, file));
  const t = L.table;
  const protein: AtomRec[] = [];
  const ligand: { x: number; y: number; z: number }[] = [];
  const chains = new Map<string, string>();
  for (let i = 0; i < t.n; i++) {
    if (t.kind[i] === 'polymer' && t.polymer[i] === 'protein' && t.element[i] !== 'H') {
      protein.push({ chain: t.asym[i]!, resSeq: t.resSeq[i]!, comp: t.resName[i]!, x: t.x[i]!, y: t.y[i]!, z: t.z[i]! });
      chains.set(t.asym[i]!, L.description.get(t.asym[i]!) ?? '');
    } else if (t.kind[i] === 'ligand' && t.resName[i] === ligandComp && (!ligandAsym || t.asym[i] === ligandAsym) && t.element[i] !== 'H') {
      ligand.push({ x: t.x[i]!, y: t.y[i]!, z: t.z[i]! });
    }
  }
  return { protein, ligand, chains: [...chains].map(([id, description]) => ({ id, description })) };
}

describe('molecular glue: CC-885 between cereblon and GSPT1 (PDB 5HXB)', async () => {
  const { protein, ligand, chains } = await setup('5hxb.bcif', '85C', 'H');
  const r = assignGlueRoles(protein, ligand, chains);
  const d = (c?: string) => chains.find((x) => x.id === c)?.description ?? '';

  it('finds the two proteins the glue joins: cereblon and GSPT1 (ERF3A)', () => {
    expect(ligand.length).toBe(31);
    expect(r.status).toBe('glue');
    expect(new Set([d(r.binder), d(r.partner)])).toEqual(new Set(['Protein cereblon', 'Eukaryotic peptide chain release factor GTP-binding subunit ERF3A']));
  });

  it('the binder is cereblon (the glutarimide sits in its pocket), not DDB1 and not a copy', () => {
    expect(d(r.binder)).toBe('Protein cereblon');
    expect(d(r.partner)).toContain('ERF3A');
    expect(r.chains.every((c) => c.ligandContacts >= 8)).toBe(true);
  });

  it('reports a real protein-protein interface, part of which touches the ligand', () => {
    expect(r.interface.atomPairs).toBeGreaterThan(20);
    expect(r.interface.binder.length).toBeGreaterThan(3);
    expect(r.interface.partner.length).toBeGreaterThan(3);
    expect(r.ligandAdjacentInterface.partner.length).toBeGreaterThan(0);
    expect(r.ligandAdjacentInterface.partner.length).toBeLessThanOrEqual(r.interface.partner.length);
    const inIface = new Set(r.interface.partner.map((x) => `${x.chain}${x.resSeq}`));
    for (const x of r.ligandAdjacentInterface.partner) expect(inIface.has(`${x.chain}${x.resSeq}`)).toBe(true);
    expect(r.notes.join(' ')).toContain('apo reference');
  });

  it('agrees with a plain all-pairs search for the ligand contacts of the binder', () => {
    const R = 4.5;
    const set = new Set<number>();
    for (const l of ligand) for (const a of protein) if (a.chain === r.binder && Math.hypot(a.x - l.x, a.y - l.y, a.z - l.z) <= R) set.add(a.resSeq);
    expect(new Set(r.ligandResidues.binder.map((x) => x.resSeq))).toEqual(set);
  });
});

describe('rapamycin between FKBP12 and FRB (PDB 2FAP)', async () => {
  const { protein, ligand, chains } = await setup('2fap.bcif', 'RAD');
  const r = assignGlueRoles(protein, ligand, chains);
  it('is a glue between FKBP and FRAP', () => {
    expect(r.status).toBe('glue');
    expect(new Set([chains.find((c) => c.id === r.binder)!.description, chains.find((c) => c.id === r.partner)!.description])).toEqual(new Set(['FK506-BINDING PROTEIN', 'FRAP']));
    expect(r.interface.atomPairs).toBeGreaterThan(20);
  });
});

describe('not a glue', () => {
  it('a ligand touching one protein only is reported as binary', async () => {
    const { protein, ligand, chains } = await setup('1cbs.bcif', 'REA');
    const r = assignGlueRoles(protein, ligand, chains);
    expect(r.status).toBe('binary');
    expect(r.partner).toBeUndefined();
    expect(r.notes.join(' ')).toContain('binder, not a glue');
  });
  it('a ligand with nothing near it gives none', () => {
    const r = assignGlueRoles([{ chain: 'A', resSeq: 1, comp: 'ALA', x: 0, y: 0, z: 0 }], [{ x: 50, y: 50, z: 50 }], [{ id: 'A', description: 'x' }]);
    expect(r.status).toBe('none');
  });
});
