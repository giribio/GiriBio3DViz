import { describe, expect, it } from 'vitest';
import { PLDDT_BANDS, bandFractions, bandIndex, bandRuns, parseAlphaFoldId, type ResidueConfidence } from './confidence';

const res = (asym: string, values: number[], start = 1): ResidueConfidence[] => values.map((plddt, i) => ({ asym, labelSeq: start + i, plddt }));

describe('pLDDT bands (the AlphaFold Database definitions)', () => {
  it('classifies at the published thresholds', () => {
    expect([95, 90.01, 90, 70, 69.99, 50, 49.99, 0].map(bandIndex)).toEqual([0, 0, 1, 1, 2, 2, 3, 3]);
    expect(PLDDT_BANDS.map((b) => b.id)).toEqual(['very-high', 'confident', 'low', 'very-low']);
    expect(PLDDT_BANDS.map((b) => b.color.toString(16))).toEqual(['53d6', '65cbf3', 'ffdb13', 'ff7d45']);
  });

  it('fractions sum to one and match a hand count', () => {
    const f = bandFractions(res('A', [95, 95, 80, 60, 40, 40, 40, 95, 71, 20]));
    expect(f).toEqual([0.3, 0.2, 0.1, 0.4]);
    expect(f.reduce((a, b) => a + b, 0)).toBeCloseTo(1);
    expect(bandFractions([])).toEqual([0, 0, 0, 0]);
  });

  it('runs: contiguous residues of one band become one range, per chain, in any input order', () => {
    const r = [...res('A', [95, 95, 95, 60, 60, 95, 40]), ...res('B', [95, 95], 10)];
    const shuffled = [...r].reverse();
    for (const input of [r, shuffled]) {
      const runs = bandRuns(input);
      expect(runs[0]!.get('A')).toEqual([[1, 3], [6, 6]]);
      expect(runs[0]!.get('B')).toEqual([[10, 11]]);
      expect(runs[2]!.get('A')).toEqual([[4, 5]]);
      expect(runs[3]!.get('A')).toEqual([[7, 7]]);
      expect(runs[1]!.size).toBe(0);
    }
  });

  it('a gap in the numbering splits a run, and every residue lands in exactly one run', () => {
    const r: ResidueConfidence[] = [1, 2, 3, 7, 8].map((s) => ({ asym: 'A', labelSeq: s, plddt: 95 }));
    expect(bandRuns(r)[0]!.get('A')).toEqual([[1, 3], [7, 8]]);
    const total = bandRuns(r).flatMap((m) => [...m.values()].flat()).reduce((n, [a, b]) => n + (b - a + 1), 0);
    expect(total).toBe(5);
  });
});

describe('parseAlphaFoldId', () => {
  it('accepts UniProt accessions and AF- model ids, in any case', () => {
    expect(parseAlphaFoldId('P04637')).toBe('P04637');
    expect(parseAlphaFoldId(' p69905 ')).toBe('P69905');
    expect(parseAlphaFoldId('AF-P04637-F1')).toBe('P04637');
    expect(parseAlphaFoldId('A0A024R161')).toBe('A0A024R161');
    expect(parseAlphaFoldId('Q8N726')).toBe('Q8N726');
  });
  it('does not mistake PDB ids or junk for UniProt', () => {
    for (const bad of ['5T35', '1CBS', '', 'hello', 'P0463', 'AF-XYZ', '12345678']) expect(parseAlphaFoldId(bad), bad).toBeNull();
  });
});
