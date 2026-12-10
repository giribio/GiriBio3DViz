/**
 * Accuracy harness for splitProtac against PROTAC-8K (Zenodo 10.5281/zenodo.14715718, CC BY 4.0,
 * derived from PROTAC-DB 3.0). The data is NOT in this repo (PROTAC-DB's terms forbid
 * redistribution). Run with:
 *   PROTAC8K_DIR=<dir containing protac.csv, target_ligand/, ligase_ligand/> \
 *   PROTAC8K_OUT=<results.json> npx vitest run packages/chem/src/protac-accuracy.test.ts
 *
 * What is measured (and what is not):
 *  - E3 family: splitter vs the database's E3 label, for every PROTAC. Real labels.
 *  - Part boundaries: PROTAC-8K ships docked warhead / E3-ligand structures named
 *    {target}_{uniprot}_{n}. They are NOT linked to rows by id, so we use them as an independent
 *    check only: a docked ligand for the row's UniProt target (or E3 name) that embeds in the
 *    PROTAC (heavy-atom graph, any bond order, >= 10 atoms) defines the true warhead / E3 atoms.
 *    This is biased toward PROTACs with such a structure; there is no linker ground truth.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { matchSmarts, perceive, type RDKit } from './core';
import { splitProtac, type ProtacSplit } from './protac';

const DIR = process.env.PROTAC8K_DIR;
const OUT = process.env.PROTAC8K_OUT;
const require = createRequire(import.meta.url);

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], field = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; } else field += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field.replace(/\r$/, '')); rows.push(row); row = []; field = ''; }
    else field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows;
}

/** TRIPOS mol2 -> V2000 query molblock: heavy atoms only, every bond "any" (bond orders in docked poses are unreliable). */
function mol2ToQuery(text: string): { n: number; molblock: string } | null {
  const sec = (name: string) => {
    const i = text.indexOf(`@<TRIPOS>${name}`);
    if (i < 0) return [];
    const rest = text.slice(i).split('\n').slice(1);
    const out: string[] = [];
    for (const l of rest) { if (l.startsWith('@<TRIPOS>')) break; if (l.trim()) out.push(l); }
    return out;
  };
  const idx = new Map<string, number>();
  const els: string[] = [];
  for (const l of sec('ATOM')) {
    const t = l.trim().split(/\s+/);
    const el = (t[5] ?? '').split('.')[0]!;
    if (!el || el === 'H' || el === 'LP' || el === 'Du') continue;
    idx.set(t[0]!, els.length);
    els.push(el.length > 1 ? el[0]!.toUpperCase() + el.slice(1).toLowerCase() : el.toUpperCase());
  }
  const bonds: [number, number][] = [];
  for (const l of sec('BOND')) {
    const t = l.trim().split(/\s+/);
    const a = idx.get(t[1]!), b = idx.get(t[2]!);
    if (a !== undefined && b !== undefined) bonds.push([a, b]);
  }
  if (els.length < 10) return null;
  const p3 = (x: number) => String(x).padStart(3);
  const lines = ['', '  vizu', '', `${p3(els.length)}${p3(bonds.length)}  0  0  0  0  0  0  0  0999 V2000`];
  for (const e of els) lines.push(`    0.0000    0.0000    0.0000 ${e.padEnd(3)} 0  0  0  0  0  0  0  0  0  0  0  0`);
  for (const [a, b] of bonds) lines.push(`${p3(a + 1)}${p3(b + 1)}  8  0`);
  lines.push('M  END', '');
  return { n: els.length, molblock: lines.join('\n') };
}

const frac = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 1000 : null);
const stats = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return { n: s.length, min: s[0], p25: s[Math.floor(s.length * 0.25)], median: s[Math.floor(s.length / 2)], p75: s[Math.floor(s.length * 0.75)], max: s[s.length - 1] };
};

describe.skipIf(!DIR)('splitProtac accuracy on PROTAC-8K', () => {
  it('measures E3 agreement, boundary accuracy and robustness', async () => {
    const dist = path.dirname(require.resolve('@rdkit/rdkit'));
    const R = await (require('@rdkit/rdkit') as (o: unknown) => Promise<RDKit>)({ locateFile: (f: string) => path.join(dist, f) });

    // ---- data ----
    const rows = parseCsv(fs.readFileSync(path.join(DIR!, 'protac.csv'), 'utf8'));
    const head = rows[0]!;
    const col = (n: string) => head.indexOf(n);
    const cE3 = col('E3 ligase'), cSmi = col('Smiles'), cUni = col('Uniprot'), cId = col('Compound ID');
    expect(cE3).toBeGreaterThan(-1);
    interface Entry { smiles: string; e3: Set<string>; uniprots: Set<string>; ids: Set<string> }
    const entries = new Map<string, Entry>();
    for (const r of rows.slice(1)) {
      const smi = r[cSmi]; if (!smi) continue;
      const e = entries.get(smi) ?? { smiles: smi, e3: new Set(), uniprots: new Set(), ids: new Set() };
      if (r[cE3]) e.e3.add(r[cE3]!.trim());
      if (r[cUni]) e.uniprots.add(r[cUni]!.trim());
      if (r[cId]) e.ids.add(r[cId]!);
      entries.set(smi, e);
    }

    const loadLigands = (sub: string) => {
      const out: { key: string; name: string; uniprot: string; n: number; molblock: string }[] = [];
      for (const f of fs.readdirSync(path.join(DIR!, sub))) {
        const m = /^(.+)_([A-Z0-9]{6,10})_(\d+)_lig_smina_out\.mol2$/.exec(f);
        if (!m) continue;
        const q = mol2ToQuery(fs.readFileSync(path.join(DIR!, sub, f), 'utf8'));
        if (q) out.push({ key: f, name: m[1]!, uniprot: m[2]!, ...q });
      }
      return out;
    };
    const targetLigs = loadLigands('target_ligand');
    const ligaseLigs = loadLigands('ligase_ligand');

    // ---- run ----
    const t0 = performance.now();
    const m = {
      unique: entries.size, parsed: 0, tooLarge: 0, invalid: 0,
      status: {} as Record<string, number>,
      e3Confusion: {} as Record<string, number>, // `${label}->${predicted}`
      labelCounts: {} as Record<string, number>,
      invariantViolations: 0,
      confidence: [] as number[], linkerAtoms: [] as number[], ambiguous: 0, ok: 0,
      linkerClass: {} as Record<string, number>,
    };
    const samples: Record<string, string[]> = {};
    type Tr = { e3?: Set<number>; wh?: Set<number>; ligandN: { e3?: number; wh?: number } };
    const evalParts: { smiles: string; split: ProtacSplit; splitOff: ProtacSplit; n: number; truth: Tr }[] = [];
    const bump = (o: Record<string, number>, k: string) => (o[k] = (o[k] ?? 0) + 1);

    for (const e of entries.values()) {
      const input = { format: 'smiles' as const, data: e.smiles };
      const mol = perceive(R, input);
      if (!mol.valid) { mol.warnings[0]?.code === 'too-large' ? m.tooLarge++ : m.invalid++; continue; }
      m.parsed++;
      const cache = new Map<string, number[][]>();
      const matcher = (sm: string) => cache.get(sm) ?? (cache.set(sm, matchSmarts(R, input, sm).matches), cache.get(sm)!);
      const s = splitProtac(mol, matcher);
      const sOff = splitProtac(mol, matcher, { absorbSaturatedRings: false });
      bump(m.status, s.status);
      const labels = [...e.e3].length ? [...e.e3] : ['(none)'];
      for (const l of labels) {
        const miss = ['CRBN', 'VHL'].includes(l) && s.e3?.family !== l;
        const fp = !['CRBN', 'VHL'].includes(l) && s.e3 !== undefined;
        if ((miss || fp) && (samples[`${miss ? 'miss' : 'fp'}:${l}`] ??= []).length < 40) samples[`${miss ? 'miss' : 'fp'}:${l}`]!.push(e.smiles);
      }
      for (const l of labels) { bump(m.labelCounts, l); bump(m.e3Confusion, `${l}->${s.e3?.family ?? '-'}`); }
      if (s.status === 'ok') {
        m.ok++;
        m.confidence.push(s.confidence);
        m.linkerAtoms.push(s.linker!.heavyAtoms);
        bump(m.linkerClass, s.linker!.classification);
        if (s.notes.some((x) => /ambiguous/.test(x))) m.ambiguous++;
        const all = s.parts.flatMap((p) => p.atoms);
        if (new Set(all).size !== all.length || all.length !== mol.atoms.length) m.invariantViolations++;
      }

      // independent ligand truth (only for rows the splitter attempted to split OR any with a ligand)
      const mm = R.get_mol(e.smiles)!;
      const truth: Tr = { ligandN: {} };
      const embed = (q: { n: number; molblock: string }) => {
        const qm = R.get_qmol(q.molblock);
        if (!qm) return null;
        try {
          const r = JSON.parse(mm.get_substruct_match(qm)) as { atoms?: number[] };
          return r.atoms?.length ? r.atoms : null;
        } finally { qm.delete(); }
      };
      for (const l of targetLigs) {
        if (!e.uniprots.has(l.uniprot) || l.n <= (truth.ligandN.wh ?? 0)) continue;
        const a = embed(l); if (a) { truth.wh = new Set(a); truth.ligandN.wh = l.n; }
      }
      for (const l of ligaseLigs) {
        if (!e.e3.has(l.name) || l.n <= (truth.ligandN.e3 ?? 0)) continue;
        const a = embed(l); if (a) { truth.e3 = new Set(a); truth.ligandN.e3 = l.n; }
      }
      mm.delete();
      if (truth.wh || truth.e3) evalParts.push({ smiles: e.smiles, split: s, splitOff: sOff, n: mol.atoms.length, truth });
    }
    const runMs = performance.now() - t0;

    // ---- E3 agreement ----
    const supported = ['CRBN', 'VHL'];
    const e3 = {
      supportedLabelled: 0, supportedCorrect: 0, supportedWrongFamily: 0, supportedMissed: 0,
      otherLabelled: 0, otherFalsePositive: 0,
      missedByLabel: {} as Record<string, number>,
    };
    for (const [k, c] of Object.entries(m.e3Confusion)) {
      const [label, pred] = k.split('->') as [string, string];
      if (supported.includes(label)) {
        e3.supportedLabelled += c;
        if (pred === label) e3.supportedCorrect += c;
        else if (pred === '-') { e3.supportedMissed += c; e3.missedByLabel[label] = (e3.missedByLabel[label] ?? 0) + c; }
        else e3.supportedWrongFamily += c;
      } else {
        e3.otherLabelled += c;
        if (pred !== '-') e3.otherFalsePositive += c;
      }
    }

    // ---- boundary accuracy vs ligand truth ----
    const score = (P: Set<number>, T: Set<number>) => {
      let inter = 0; for (const a of P) if (T.has(a)) inter++;
      return { precision: inter / P.size, recall: inter / T.size, jaccard: inter / (P.size + T.size - inter), extra: P.size - inter, missing: T.size - inter };
    };
    const agg = (label: 'wh' | 'e3', variant: 'split' | 'splitOff' = 'split') => {
      const rowsS = evalParts
        .filter((x) => x[variant].status === 'ok' && x.truth[label])
        .map((x) => {
          const P = new Set(x[variant].parts.find((p) => p.role === (label === 'wh' ? 'warhead' : 'e3-ligand'))!.atoms);
          return { ...score(P, x.truth[label]!), conf: x[variant].confidence, exact: P.size === x.truth[label]!.size && [...P].every((a) => x.truth[label]!.has(a)) };
        });
      const n = rowsS.length;
      const avg = (f: (r: (typeof rowsS)[number]) => number) => (n ? Math.round((rowsS.reduce((s, r) => s + f(r), 0) / n) * 1000) / 1000 : null);
      return {
        n, exact: frac(rowsS.filter((r) => r.exact).length, n),
        containsTruth: frac(rowsS.filter((r) => r.missing === 0).length, n),
        meanJaccard: avg((r) => r.jaccard), meanPrecision: avg((r) => r.precision), meanRecall: avg((r) => r.recall),
        extraAtoms: stats(rowsS.map((r) => r.extra)), missingAtoms: stats(rowsS.map((r) => r.missing)),
        // how many truth atoms fall outside our part (0..9, 10+); a spike at 1-3 = systematic boundary offset
        missingHist: Object.fromEntries([...Array(11).keys()].map((k) => [k === 10 ? '10+' : String(k), rowsS.filter((r) => (k === 10 ? r.missing >= 10 : r.missing === k)).length])),
        extraHist: Object.fromEntries([...Array(11).keys()].map((k) => [k === 10 ? '10+' : String(k), rowsS.filter((r) => (k === 10 ? r.extra >= 10 : r.extra === k)).length])),
        highConfidence: (() => { const h = rowsS.filter((r) => r.conf >= 0.8); return { n: h.length, containsTruth: frac(h.filter((r) => r.missing === 0).length, h.length), meanJaccard: h.length ? Math.round((h.reduce((s, r) => s + r.jaccard, 0) / h.length) * 1000) / 1000 : null }; })(),
        lowConfidence: (() => { const l = rowsS.filter((r) => r.conf < 0.8); return { n: l.length, containsTruth: frac(l.filter((r) => r.missing === 0).length, l.length), meanJaccard: l.length ? Math.round((l.reduce((s, r) => s + r.jaccard, 0) / l.length) * 1000) / 1000 : null }; })(),
      };
    };
    // linker size where both truths exist and do not overlap: linkerTruth = rest of molecule
    const linkerErrFor = (variant: 'split' | 'splitOff') => {
      const errs: number[] = [];
      for (const x of evalParts) {
        if (x[variant].status !== 'ok' || !x.truth.wh || !x.truth.e3) continue;
        if ([...x.truth.wh].some((a) => x.truth.e3!.has(a))) continue;
        const truthLinker = x.n - x.truth.wh.size - x.truth.e3.size;
        errs.push(x[variant].parts.filter((p) => p.role === 'linker').reduce((s, p) => s + p.atoms.length, 0) - truthLinker);
      }
      return errs;
    };
    const linkerErr = linkerErrFor('split');
    const linkerErrOff = linkerErrFor('splitOff');
    const linkerSummary = (errs: number[]) => ({ n: errs.length, exact: frac(errs.filter((d) => d === 0).length, errs.length), within2: frac(errs.filter((d) => Math.abs(d) <= 2).length, errs.length), predictedMinusTruth: stats(errs) });

    const summary = {
      dataset: { uniquePROTACSmiles: m.unique, parsed: m.parsed, tooLarge: m.tooLarge, invalid: m.invalid, runSeconds: Math.round(runMs / 100) / 10, msPerMolecule: Math.round((runMs / m.unique) * 100) / 100 },
      status: m.status,
      e3Agreement: { ...e3, accuracyOnSupportedLabels: frac(e3.supportedCorrect, e3.supportedLabelled), falsePositiveRateOnOtherLabels: frac(e3.otherFalsePositive, e3.otherLabelled) },
      labelCounts: Object.fromEntries(Object.entries(m.labelCounts).sort((a, b) => b[1] - a[1])),
      splitOk: { n: m.ok, invariantViolations: m.invariantViolations, ambiguousFlagged: m.ambiguous, confidence: stats(m.confidence), linkerHeavyAtoms: stats(m.linkerAtoms), linkerClass: m.linkerClass },
      truthCoverage: { rowsWithAnyLigandTruth: evalParts.length, warheadTruth: evalParts.filter((x) => x.truth.wh).length, e3Truth: evalParts.filter((x) => x.truth.e3).length },
      warhead: agg('wh'), e3Ligand: agg('e3'),
      linkerSizeError: linkerSummary(linkerErr),
      variantNoAbsorbSaturatedRings: { warhead: agg('wh', 'splitOff'), linkerSizeError: linkerSummary(linkerErrOff) },
    };
    if (OUT) {
      fs.writeFileSync(OUT, JSON.stringify(summary, null, 2));
      fs.writeFileSync(OUT.replace(/\.json$/, '.samples.json'), JSON.stringify(samples, null, 1)); // structures from the dataset: keep out of the repo
    }
    console.log('ACC ' + JSON.stringify(summary));
    expect(m.invariantViolations).toBe(0); // structural guarantee, not an accuracy claim
  }, 900_000);
});
