/**
 * Structure-level selection: an atom table (struct-of-arrays) for a loaded complex, and one evaluator that the
 * PyMOL, ChimeraX and VMD dialects all compile down to. Pure TypeScript, no Mol*.
 */

export type AtomKind = 'polymer' | 'ligand' | 'water' | 'ion' | 'branched' | 'other';

export interface AtomTable {
  n: number;
  /** label_asym_id: unique per chain instance, including each ligand and water chain */
  asym: string[];
  /** author chain id: what people type ("A") */
  chain: string[];
  /** author residue number and insertion code */
  resSeq: number[];
  ins: string[];
  /** label_seq_id: 1-based index into the ENTITY sequence (0 for non-polymer atoms). Numbering results map back through this. */
  labelSeq: number[];
  resName: string[];
  atomName: string[];
  element: string[];
  x: ArrayLike<number>;
  y: ArrayLike<number>;
  z: ArrayLike<number>;
  kind: AtomKind[];
  /** 'protein' | 'nucleic' for polymer atoms, '' otherwise */
  polymer: ('protein' | 'nucleic' | '')[];
}

/** Predicate tree: what every dialect compiles to. */
export type IR =
  | { op: 'all' }
  | { op: 'none' }
  | { op: 'and' | 'or'; a: IR; b: IR }
  | { op: 'not'; a: IR }
  | { op: 'chain'; ids: string[] }
  | { op: 'asym'; ids: string[] }
  | { op: 'resi'; ranges: [number, number][] }
  /** label_seq_id (index into the entity sequence) */
  | { op: 'labelseq'; ranges: [number, number][] }
  | { op: 'resn'; names: string[] }
  | { op: 'name'; names: string[] }
  | { op: 'elem'; names: string[] }
  | { op: 'kind'; kinds: AtomKind[] }
  | { op: 'polymer'; type: 'protein' | 'nucleic' }
  | { op: 'backbone' }
  | { op: 'sidechain' }
  | { op: 'hydrogen' }
  /** atoms within r Angstrom of `a`; `include` keeps `a` itself in the result (PyMOL "expand"/VMD "within") */
  | { op: 'within'; r: number; a: IR; include: boolean }
  | { op: 'byres'; a: IR };

const BACKBONE = new Set(['N', 'CA', 'C', 'O', 'OXT', "P", "OP1", "OP2", "O5'", "C5'", "C4'", "O4'", "C3'", "O3'", "C2'", "C1'", "O2'"]);

/** wildcard match for names ("C*", "O?"): case-insensitive */
const wild = (pattern: string): RegExp => new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 'i');

class Grid {
  private cells = new Map<number, number[]>();
  constructor(private t: AtomTable, private cell: number) {
    for (let i = 0; i < t.n; i++) {
      const k = this.key(Math.floor(t.x[i]! / cell), Math.floor(t.y[i]! / cell), Math.floor(t.z[i]! / cell));
      (this.cells.get(k) ?? this.cells.set(k, []).get(k)!).push(i);
    }
  }
  private key = (a: number, b: number, c: number) => (a + 512) * 1_048_576 + (b + 512) * 1024 + (c + 512);
  near(i: number, r: number, cb: (j: number) => void) {
    const { x, y, z } = this.t, c = this.cell, r2 = r * r;
    const [cx, cy, cz] = [Math.floor(x[i]! / c), Math.floor(y[i]! / c), Math.floor(z[i]! / c)];
    const m = Math.ceil(r / c);
    for (let a = cx - m; a <= cx + m; a++) for (let b = cy - m; b <= cy + m; b++) for (let d = cz - m; d <= cz + m; d++) {
      const cell = this.cells.get(this.key(a, b, d));
      if (!cell) continue;
      for (const j of cell) {
        const dx = x[j]! - x[i]!, dy = y[j]! - y[i]!, dz = z[j]! - z[i]!;
        if (dx * dx + dy * dy + dz * dz <= r2) cb(j);
      }
    }
  }
}

export class AtomSelector {
  private grids = new Map<number, Grid>();
  private resId: Int32Array;
  private nRes: number;

  constructor(readonly t: AtomTable) {
    this.resId = new Int32Array(t.n);
    const ids = new Map<string, number>();
    for (let i = 0; i < t.n; i++) {
      const k = `${t.asym[i]}|${t.resSeq[i]}|${t.ins[i]}`;
      let id = ids.get(k);
      if (id === undefined) { id = ids.size; ids.set(k, id); }
      this.resId[i] = id;
    }
    this.nRes = ids.size;
  }

  private grid(r: number) {
    const cell = Math.max(2, r);
    return this.grids.get(cell) ?? this.grids.set(cell, new Grid(this.t, cell)).get(cell)!;
  }

  /** boolean mask over atoms */
  evaluate(node: IR): Uint8Array {
    const { t } = this;
    const m = new Uint8Array(t.n);
    const each = (f: (i: number) => boolean) => { for (let i = 0; i < t.n; i++) if (f(i)) m[i] = 1; return m; };
    switch (node.op) {
      case 'all': return m.fill(1);
      case 'none': return m;
      case 'and': { const a = this.evaluate(node.a), b = this.evaluate(node.b); return a.map((v, i) => (v && b[i] ? 1 : 0)) as Uint8Array; }
      case 'or': { const a = this.evaluate(node.a), b = this.evaluate(node.b); return a.map((v, i) => (v || b[i] ? 1 : 0)) as Uint8Array; }
      case 'not': return this.evaluate(node.a).map((v) => (v ? 0 : 1)) as Uint8Array;
      case 'chain': { const s = new Set(node.ids.map((x) => x.toUpperCase())); return each((i) => s.has(t.chain[i]!.toUpperCase())); }
      case 'asym': { const s = new Set(node.ids.map((x) => x.toUpperCase())); return each((i) => s.has(t.asym[i]!.toUpperCase())); }
      case 'resi': return each((i) => node.ranges.some(([lo, hi]) => t.resSeq[i]! >= lo && t.resSeq[i]! <= hi));
      case 'labelseq': return each((i) => t.labelSeq[i]! > 0 && node.ranges.some(([lo, hi]) => t.labelSeq[i]! >= lo && t.labelSeq[i]! <= hi));
      case 'resn': { const s = node.names.map(wild); return each((i) => s.some((r) => r.test(t.resName[i]!))); }
      case 'name': { const s = node.names.map(wild); return each((i) => s.some((r) => r.test(t.atomName[i]!))); }
      case 'elem': { const s = new Set(node.names.map((x) => x.toUpperCase())); return each((i) => s.has(t.element[i]!.toUpperCase())); }
      case 'kind': { const s = new Set(node.kinds); return each((i) => s.has(t.kind[i]!)); }
      case 'polymer': return each((i) => t.polymer[i] === node.type);
      case 'backbone': return each((i) => t.polymer[i] !== '' && BACKBONE.has(t.atomName[i]!.toUpperCase()));
      case 'sidechain': return each((i) => t.polymer[i] === 'protein' && !BACKBONE.has(t.atomName[i]!.toUpperCase()) && t.element[i]!.toUpperCase() !== 'H');
      case 'hydrogen': return each((i) => ['H', 'D'].includes(t.element[i]!.toUpperCase()));
      case 'byres': {
        const src = this.evaluate(node.a);
        const hit = new Uint8Array(this.nRes);
        for (let i = 0; i < t.n; i++) if (src[i]) hit[this.resId[i]!] = 1;
        return each((i) => !!hit[this.resId[i]!]);
      }
      case 'within': {
        const src = this.evaluate(node.a);
        const g = this.grid(node.r);
        for (let i = 0; i < t.n; i++) if (src[i]) g.near(i, node.r, (j) => { m[j] = 1; });
        if (!node.include) for (let i = 0; i < t.n; i++) if (src[i]) m[i] = 0;
        return m;
      }
    }
  }

  /** atom indices of a mask */
  static indices(mask: Uint8Array): number[] {
    const out: number[] = [];
    mask.forEach((v, i) => { if (v) out.push(i); });
    return out;
  }
}
