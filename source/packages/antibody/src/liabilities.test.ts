import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { findLiabilities, type NumberedDomain, type NumberResponse } from './index';

const fixture = JSON.parse(fs.readFileSync(path.resolve(__dirname, '__fixtures__/1n8z-imgt.json'), 'utf8')) as NumberResponse;
const domain = (id: string): NumberedDomain => fixture.results.find((r) => r.id === id)!.domains[0]!;

// trastuzumab Fab (PDB 1N8Z chains B and A), the sequences that were numbered
const VH = 'EVQLVESGGGLVQPGGSLRLSCAASGFNIKDTYIHWVRQAPGKGLEWVARIYPTNGYTRYADSVKGRFTISADTSKNTAYLQMNSLRAEDTAVYYCSRWGGDGFYAMDYWGQGTLVTVSSASTKGPSVFPLAPSSKSTSGGTAALGCLVKDYFPEPVTVSWNSGALTSGVHTFPAVLQSSGLYSLSSVVTVPSSSLGTQTYICNVNHKPSNTKVDKKVEP';
const VL = 'DIQMTQSPSSLSASVGDRVTITCRASQDVNTAVAWYQQKPGKAPKLLIYSASFLYSGVPSRFSGSRSGTDFTLTISSLQPEDFATYYCQQHYTTPPTFGQGTKVEIKRTVAAPSVFIFPPSDEQLKSGTASVVCLLNNFYPREAKVQWKVDNALQSGNSQESVTEQDSKDSTYSLSSTLTLSKADYEKHKVYACEVTHQGLSSPVTKSFNRGEC';

describe('liabilities in trastuzumab, against what the literature reports for it', () => {
  const h = findLiabilities(VH, domain('B'));
  const l = findLiabilities(VL, domain('A'));

  it('the numbered domains belong to these sequences', () => {
    for (const r of domain('B').residues) expect(VH[r.i]).toBe(r.a);
    for (const r of domain('A').residues) expect(VL[r.i]).toBe(r.a);
  });

  it('heavy chain: Asn55 deamidation (NG) and Asp102 isomerisation (DG), both high, in sequential numbering as published (Harris 2001)', () => {
    const asn55 = h.find((x) => x.rule === 'deamidation' && x.sequenceNumber === 55);
    expect(asn55).toMatchObject({ motif: 'NG', severity: 'high', region: 'CDR2' });
    const asp102 = h.find((x) => x.rule === 'isomerisation' && x.sequenceNumber === 102);
    expect(asp102).toMatchObject({ motif: 'DG', severity: 'high', region: 'CDR3' });
    expect(VH[54]).toBe('N');
    expect(VH[101]).toBe('D');
  });

  it('light chain: Asn30 in CDR-L1 is followed by Thr, a low-severity deamidation motif', () => {
    const asn30 = l.find((x) => x.rule === 'deamidation' && x.sequenceNumber === 30);
    expect(asn30).toMatchObject({ motif: 'NT', severity: 'low', region: 'CDR1' });
  });

  it('also reports the CDR-H3 methionine and tryptophan as oxidation sites, and nothing like a glycosylation sequon or free cysteine', () => {
    expect(h.filter((x) => x.rule === 'oxidation').map((x) => x.motif).sort()).toEqual(['M', 'W']);
    for (const x of [...h, ...l]) { expect(x.rule).not.toBe('N-glycosylation'); expect(x.rule).not.toBe('free cysteine'); }
  });

  it('every liability sits inside its CDR and carries its IMGT position label', () => {
    const d = domain('B');
    for (const x of h) {
      const g = d.regions[x.region]!;
      expect(x.index).toBeGreaterThanOrEqual(g.start);
      expect(x.index).toBeLessThanOrEqual(g.end);
      expect(x.position).toBe(d.residues.find((r) => r.i === x.index)!.p);
    }
  });
});

describe('rules on made-up CDRs', () => {
  const dom = (seq: string): NumberedDomain => ({
    chain_type: 'H', species: 'human', scheme: 'imgt', seq_start: 0, seq_end: seq.length - 1, bitscore: 100, evalue: 0,
    residues: [...seq].map((a, i) => ({ i, p: String(i + 1), a, r: 'CDR1' as const })),
    regions: { CDR1: { start: 0, end: seq.length - 1, sequence: seq } },
  });
  const rules = (seq: string) => findLiabilities(seq, dom(seq)).map((x) => `${x.rule}:${x.motif}:${x.severity}`);

  it('deamidation and isomerisation severities follow the motif', () => {
    expect(rules('NG')).toEqual(['deamidation:NG:high']);
    expect(rules('NA')).toEqual(['deamidation:NA:low']);
    expect(rules('DS')).toEqual(['isomerisation:DS:medium']);
    expect(rules('DP')).toEqual(['fragmentation:DP:medium']);
  });
  it('an N-X-S/T sequon is a glycosylation site unless X is proline', () => {
    expect(rules('NKS')).toContain('N-glycosylation:NKS:high');
    expect(rules('NAT')).toContain('N-glycosylation:NAT:high');
    expect(rules('NPS').some((x) => x.startsWith('N-glycosylation'))).toBe(false);
  });
  it('free Cys, Met and Trp are flagged; clean sequences give nothing', () => {
    expect(rules('C')).toEqual(['free cysteine:C:high']);
    expect(rules('M')).toEqual(['oxidation:M:medium']);
    expect(rules('GYSFTTYA')).toEqual([]);
    expect(findLiabilities('NG', { ...dom('NG'), regions: {} })).toEqual([]); // no CDRs numbered: nothing to scan
  });
});
