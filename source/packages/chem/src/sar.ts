/**
 * SAR table: one row per compound, computed columns next to whatever columns the user brought (activity, batch, ...).
 *
 * `parseCompoundTable` reads pasted CSV/TSV text; `sarRow` turns one analysed molecule into the computed columns.
 * Nothing here talks to the network, and every number comes from RDKit (descriptors) or the PROTAC splitter.
 */
import type { AnalyzeResult } from './analyze';

export interface CompoundInput {
  /** 1-based line number in the pasted text (for error messages) */
  line: number;
  name: string;
  smiles: string;
  /** the user's other columns, as typed */
  extra: Record<string, string>;
}

export interface ParsedTable {
  /** the user's extra columns, in order */
  extraColumns: string[];
  compounds: CompoundInput[];
  errors: string[];
}

export const MAX_COMPOUNDS = 300;

/** split one delimited line; honours double quotes and "" as an escaped quote */
function splitLine(line: string, delim: string): string[] {
  const out: string[] = [];
  let cur = '', quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (quoted) {
      if (ch === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else quoted = false; } else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === delim) { out.push(cur); cur = ''; } else cur += ch;
  }
  out.push(cur);
  return out.map((c) => c.trim());
}

function detectDelimiter(header: string): string {
  const counts: [string, number][] = [['\t', 0], [',', 0], [';', 0]];
  for (const c of counts) c[1] = header.split(c[0]).length - 1;
  counts.sort((a, b) => b[1] - a[1]);
  return counts[0]![1] > 0 ? counts[0]![0] : ',';
}

/**
 * Header row required. A column called smiles / canonical_smiles / structure is the structure; name / id / compound /
 * title is the label (rows without one are called "compound N"). A single column of bare SMILES (no header) also works.
 */
export function parseCompoundTable(text: string): ParsedTable {
  const lines = text.split(/\r?\n/).map((l, i) => ({ l, n: i + 1 })).filter((x) => x.l.trim() && !x.l.trim().startsWith('#'));
  const errors: string[] = [];
  if (!lines.length) return { extraColumns: [], compounds: [], errors: ['Nothing to read: paste a table with a header row, or one SMILES per line.'] };

  const first = lines[0]!.l;
  const delim = detectDelimiter(first);
  const head = splitLine(first, delim).map((h) => h.toLowerCase());
  const smilesAt = head.findIndex((h) => ['smiles', 'canonical_smiles', 'canonicalsmiles', 'structure', 'smi'].includes(h));
  // no header at all: treat every line as "SMILES [name]"
  if (smilesAt < 0) {
    const compounds = lines.map((x, k) => {
      const [smi, ...rest] = x.l.split(/\s+/);
      return { line: x.n, name: rest.join(' ') || `compound ${k + 1}`, smiles: smi!, extra: {} };
    });
    return { extraColumns: [], compounds: compounds.slice(0, MAX_COMPOUNDS), errors: compounds.length > MAX_COMPOUNDS ? [`Only the first ${MAX_COMPOUNDS} compounds are used.`] : [] };
  }
  const nameAt = head.findIndex((h, i) => i !== smilesAt && ['name', 'id', 'compound', 'title', 'compound_id', 'molecule'].includes(h));
  const names = splitLine(first, delim);
  const extraIdx = names.map((_, i) => i).filter((i) => i !== smilesAt && i !== nameAt);
  const compounds: CompoundInput[] = [];
  lines.slice(1).forEach((x, k) => {
    const cells = splitLine(x.l, delim);
    const smiles = cells[smilesAt] ?? '';
    if (!smiles) { errors.push(`Line ${x.n}: no SMILES, skipped.`); return; }
    const extra: Record<string, string> = {};
    for (const i of extraIdx) extra[names[i]!] = cells[i] ?? '';
    compounds.push({ line: x.n, name: (nameAt >= 0 ? cells[nameAt] : '') || `compound ${k + 1}`, smiles, extra });
  });
  if (compounds.length > MAX_COMPOUNDS) { errors.push(`Only the first ${MAX_COMPOUNDS} of ${compounds.length} compounds are used.`); compounds.length = MAX_COMPOUNDS; }
  return { extraColumns: extraIdx.map((i) => names[i]!), compounds, errors };
}

export interface SarRow {
  name: string;
  smiles: string;
  line: number;
  extra: Record<string, string>;
  /** false when RDKit could not read the structure (the row stays, with the reason, so nothing silently disappears) */
  valid: boolean;
  problem?: string;
  heavy?: number;
  mw?: number;
  logp?: number;
  tpsa?: number;
  hbd?: number;
  hba?: number;
  rotb?: number;
  /** PROTAC split: 'ok' or why not; the family and the size of each part */
  split?: string;
  e3?: string;
  e3Atoms?: number;
  linkerAtoms?: number;
  warheadAtoms?: number;
  /** atoms of the shortest chain joining the E3 ligand to the warhead, counting only linker atoms */
  confidence?: number;
}

export function sarRow(c: CompoundInput, r: AnalyzeResult): SarRow {
  const base = { name: c.name, smiles: c.smiles, line: c.line, extra: c.extra };
  if (!r.mol.valid) return { ...base, valid: false, problem: r.mol.warnings.find((w) => w.severity === 'error')?.message ?? 'RDKit could not read this structure' };
  const d = r.mol.descriptors ?? {};
  const size = (role: string) => r.split.parts.find((p) => p.role === role)?.atoms.length;
  const row: SarRow = {
    ...base, valid: true,
    heavy: r.mol.atoms.filter((a) => a.element > 1).length,
    ...(d.exactmw !== undefined ? { mw: d.exactmw } : {}),
    ...(d.CrippenLogP !== undefined ? { logp: d.CrippenLogP } : {}),
    ...(d.tpsa !== undefined ? { tpsa: d.tpsa } : {}),
    ...(d.NumHBD !== undefined ? { hbd: d.NumHBD } : {}),
    ...(d.NumHBA !== undefined ? { hba: d.NumHBA } : {}),
    ...(d.NumRotatableBonds !== undefined ? { rotb: d.NumRotatableBonds } : {}),
    split: r.split.status,
  };
  if (r.split.e3) row.e3 = r.split.e3.family;
  if (r.split.status === 'ok') {
    const e3 = size('e3-ligand'), linker = size('linker'), warhead = size('warhead');
    if (e3 !== undefined) row.e3Atoms = e3;
    row.linkerAtoms = linker ?? 0;
    if (warhead !== undefined) row.warheadAtoms = warhead;
    row.confidence = r.split.confidence;
  }
  return row;
}

export type SarColumn = { key: string; label: string; numeric: boolean; extra?: boolean };

export const COMPUTED_COLUMNS: SarColumn[] = [
  { key: 'mw', label: 'MW', numeric: true }, { key: 'logp', label: 'cLogP', numeric: true }, { key: 'tpsa', label: 'TPSA', numeric: true },
  { key: 'hbd', label: 'HBD', numeric: true }, { key: 'hba', label: 'HBA', numeric: true }, { key: 'rotb', label: 'Rot. bonds', numeric: true },
  { key: 'heavy', label: 'Heavy atoms', numeric: true },
  { key: 'e3', label: 'E3 family', numeric: false }, { key: 'e3Atoms', label: 'E3 atoms', numeric: true },
  { key: 'linkerAtoms', label: 'Linker atoms', numeric: true }, { key: 'warheadAtoms', label: 'Warhead atoms', numeric: true },
];

/** value of a column for sorting/filtering/export; undefined when the row has none */
export function cell(row: SarRow, col: SarColumn): string | number | undefined {
  if (col.extra) {
    const v = row.extra[col.key];
    if (v === undefined || v === '') return undefined;
    if (col.numeric) { const n = Number(v.replace(/^[<>~≈]+\s*/, '')); return Number.isFinite(n) ? n : undefined; }
    return v;
  }
  return (row as unknown as Record<string, string | number | undefined>)[col.key];
}

/** the user's extra columns, flagged numeric when every non-empty value parses as a number (a leading < > ~ is allowed) */
export function extraColumns(names: string[], rows: SarRow[]): SarColumn[] {
  return names.map((key) => {
    const vals = rows.map((r) => r.extra[key]).filter((v): v is string => !!v);
    const numeric = vals.length > 0 && vals.every((v) => Number.isFinite(Number(v.replace(/^[<>~≈]+\s*/, ''))));
    return { key, label: key, numeric, extra: true };
  });
}

export function sortRows(rows: SarRow[], col: SarColumn, dir: 1 | -1): SarRow[] {
  return [...rows].sort((a, b) => {
    const x = cell(a, col), y = cell(b, col);
    if (x === undefined && y === undefined) return 0;
    if (x === undefined) return 1; // rows without a value always sink to the bottom
    if (y === undefined) return -1;
    return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true })) * dir;
  });
}

const csvCell = (v: unknown) => { const s = v === undefined || v === null ? '' : String(v); return /[",\n\t;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

export function toCsv(rows: SarRow[], cols: SarColumn[]): string {
  const head = ['name', 'smiles', ...cols.map((c) => c.label), 'note'];
  const lines = rows.map((r) => [r.name, r.smiles, ...cols.map((c) => { const v = cell(r, c); return typeof v === 'number' ? Math.round(v * 1000) / 1000 : v; }), r.valid ? '' : r.problem ?? 'invalid'].map(csvCell).join(','));
  return [head.map(csvCell).join(','), ...lines].join('\n') + '\n';
}
