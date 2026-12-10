/**
 * Model confidence (AlphaFold pLDDT) bands and helpers. Pure functions: no Mol*, so they are unit-testable.
 *
 * pLDDT is the model's own estimate of how well each residue's local geometry would match an experiment. It is not
 * experimental evidence and says nothing about whether a region is correctly placed relative to others (that is PAE).
 * The four bands and their colours are the ones the AlphaFold Database uses, so a model looks the same here as there.
 */
export interface ConfidenceBand {
  id: 'very-high' | 'confident' | 'low' | 'very-low';
  label: string;
  /** colour as 0xRRGGBB */
  color: number;
}

export const PLDDT_BANDS: ConfidenceBand[] = [
  { id: 'very-high', label: 'Very high (pLDDT above 90)', color: 0x0053d6 },
  { id: 'confident', label: 'Confident (70 to 90)', color: 0x65cbf3 },
  { id: 'low', label: 'Low (50 to 70)', color: 0xffdb13 },
  { id: 'very-low', label: 'Very low (below 50)', color: 0xff7d45 },
];

/** index into PLDDT_BANDS: above 90, 70 to 90, 50 to 70, below 50 */
export const bandIndex = (plddt: number): number => (plddt > 90 ? 0 : plddt >= 70 ? 1 : plddt >= 50 ? 2 : 3);

export interface ResidueConfidence {
  /** label_asym_id */
  asym: string;
  /** label_seq_id */
  labelSeq: number;
  plddt: number;
}

/** Fraction of residues in each band, in PLDDT_BANDS order (sums to 1; zeros for an empty list). */
export function bandFractions(res: ResidueConfidence[]): number[] {
  const n = [0, 0, 0, 0];
  for (const r of res) n[bandIndex(r.plddt)]!++;
  return n.map((c) => (res.length ? c / res.length : 0));
}

/**
 * Contiguous runs of residues in one band, per chain: `result[band]` maps a chain to [first, last] label_seq_id pairs.
 * Runs make short expressions (one range test per run) however large the protein is.
 */
export function bandRuns(res: ResidueConfidence[]): Map<string, [number, number][]>[] {
  const out: Map<string, [number, number][]>[] = PLDDT_BANDS.map(() => new Map());
  const sorted = [...res].sort((a, b) => (a.asym < b.asym ? -1 : a.asym > b.asym ? 1 : a.labelSeq - b.labelSeq));
  let last: { asym: string; seq: number; band: number } | null = null;
  for (const r of sorted) {
    const band = bandIndex(r.plddt);
    const runs = out[band]!.get(r.asym) ?? out[band]!.set(r.asym, []).get(r.asym)!;
    if (last && last.asym === r.asym && last.band === band && r.labelSeq === last.seq + 1) runs[runs.length - 1]![1] = r.labelSeq;
    else runs.push([r.labelSeq, r.labelSeq]);
    last = { asym: r.asym, seq: r.labelSeq, band };
  }
  return out;
}

/** Accept "AF-P04637-F1" or a bare UniProt accession (P04637, A0A024R161); anything else gives null. */
export function parseAlphaFoldId(text: string): string | null {
  const t = text.trim().toUpperCase();
  const af = /^AF-([A-Z0-9]{6,10})-F\d+$/.exec(t);
  const acc = af ? af[1]! : t;
  return /^(?:[OPQ][0-9][A-Z0-9]{3}[0-9]|[A-NR-Z][0-9](?:[A-Z][A-Z0-9]{2}[0-9]){1,2})$/.test(acc) ? acc : null;
}
