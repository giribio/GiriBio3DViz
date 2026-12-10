/**
 * Sequence liabilities in antibody CDRs: motifs known to degrade or modify an antibody during storage or production.
 * Rule-based and local; no structure or network needed. It reports where a motif sits, not how fast it reacts: reactivity
 * depends on structure and formulation, so severity is the usual literature ranking of the motif, nothing more.
 *
 *  deamidation   Asn followed by Gly (high); Ser or His (medium); Thr, Asn or Ala (low)
 *  isomerisation Asp followed by Gly (high); Ser, Thr, Asp or His (medium)
 *  N-glycosylation  Asn-X-Ser/Thr with X not Pro (high: a glycan site in a CDR changes binding and heterogeneity)
 *  fragmentation Asp-Pro (medium: acid-labile peptide bond)
 *  oxidation     Met (medium), Trp (medium)
 *  free cysteine any Cys inside a CDR (high: V-domain cysteines are normally in the framework)
 */
import type { NumberedDomain, Region } from './index';

export type Severity = 'high' | 'medium' | 'low';
export type LiabilityRule = 'deamidation' | 'isomerisation' | 'N-glycosylation' | 'fragmentation' | 'oxidation' | 'free cysteine';

export interface Liability {
  rule: LiabilityRule;
  severity: Severity;
  /** the motif as it appears, e.g. "NG" or "NSS" */
  motif: string;
  region: Region;
  /** 0-based index of the susceptible residue in the sequence that was numbered */
  index: number;
  /** its position label in the numbering scheme, e.g. "66" or "111A" */
  position: string;
  /** 1-based sequence number of the residue */
  sequenceNumber: number;
}

const DEAMID: Record<string, Severity> = { G: 'high', S: 'medium', H: 'medium', T: 'low', N: 'low', A: 'low' };
const ISOM: Record<string, Severity> = { G: 'high', S: 'medium', T: 'medium', D: 'medium', H: 'medium' };

/** Liabilities inside the CDRs of one numbered domain. `sequence` is the sequence the domain was numbered from. */
export function findLiabilities(sequence: string, domain: NumberedDomain, regions: Region[] = ['CDR1', 'CDR2', 'CDR3']): Liability[] {
  const out: Liability[] = [];
  const pos = new Map(domain.residues.map((r) => [r.i, r.p]));
  for (const region of regions) {
    const g = domain.regions[region];
    if (!g) continue;
    for (let i = g.start; i <= g.end; i++) {
      const a = sequence[i]!, b = sequence[i + 1], c = sequence[i + 2];
      const add = (rule: LiabilityRule, severity: Severity, motif: string) =>
        out.push({ rule, severity, motif, region, index: i, position: pos.get(i) ?? '?', sequenceNumber: i + 1 });
      if (a === 'N' && b && DEAMID[b]) add('deamidation', DEAMID[b]!, a + b);
      if (a === 'D' && b && ISOM[b]) add('isomerisation', ISOM[b]!, a + b);
      if (a === 'D' && b === 'P') add('fragmentation', 'medium', 'DP');
      if (a === 'N' && b && b !== 'P' && (c === 'S' || c === 'T')) add('N-glycosylation', 'high', a + b + c);
      if (a === 'M') add('oxidation', 'medium', 'M');
      if (a === 'W') add('oxidation', 'medium', 'W');
      if (a === 'C') add('free cysteine', 'high', 'C');
    }
  }
  return out.sort((x, y) => x.index - y.index || x.rule.localeCompare(y.rule));
}

export const SEVERITY_RANK: Record<Severity, number> = { high: 0, medium: 1, low: 2 };
