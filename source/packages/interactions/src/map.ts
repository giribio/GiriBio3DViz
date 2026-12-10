/**
 * A 2D protein-ligand interaction map as SVG: the ligand drawn flat in the middle, each interacting residue as a labelled
 * circle around it, and a line from the ligand atom (or ring) to the residue for every interaction, coloured and dashed by kind
 * with its distance in Å. Pure: it takes a 2D layout of the ligand and the interactions, and returns text.
 *
 * The residues are placed where their interactions leave the ligand, then pushed apart (and out of the drawing of the ligand)
 * by a small deterministic relaxation, so the same input always gives the same picture.
 */
import { KIND_LABEL, interactionResidueLabel, type Interaction, type InteractionKind } from './find';

export interface MapAtom { symbol: string; x: number; y: number }
export interface MapBond { a: number; b: number; order: number; aromatic?: boolean }
export interface MapLigand { atoms: MapAtom[]; bonds: MapBond[] }

export interface MapOptions {
  title?: string;
  subtitle?: string;
  /** residue circles keep at least this gap in px (default 8) */
  gap?: number;
}

export interface MapResult {
  svg: string;
  width: number;
  height: number;
  /** one per residue shown, in drawing coordinates */
  nodes: { label: string; x: number; y: number; r: number }[];
  lines: number;
}

/** colour-blind-safe (Okabe-Ito), one per kind */
export const KIND_STYLE: Record<InteractionKind, { color: string; dash: string; width: number }> = {
  'hydrogen-bond': { color: '#009E73', dash: '7 4', width: 2.2 },
  'salt-bridge': { color: '#CC79A7', dash: '2 3', width: 2.6 },
  metal: { color: '#666666', dash: '', width: 2.2 },
  hydrophobic: { color: '#E69F00', dash: '1.5 3.5', width: 1.8 },
  'pi-stack': { color: '#0072B2', dash: '9 3 2 3', width: 2.2 },
  'cation-pi': { color: '#56B4E9', dash: '9 3 2 3', width: 2.2 },
  'halogen-bond': { color: '#D55E00', dash: '5 3', width: 2.2 },
};

type ResClass = 'hydrophobic' | 'aromatic' | 'polar' | 'positive' | 'negative' | 'other';
const CLASS_OF: Record<string, ResClass> = {
  ALA: 'hydrophobic', VAL: 'hydrophobic', LEU: 'hydrophobic', ILE: 'hydrophobic', MET: 'hydrophobic', PRO: 'hydrophobic', GLY: 'hydrophobic', CYS: 'hydrophobic',
  PHE: 'aromatic', TYR: 'aromatic', TRP: 'aromatic',
  SER: 'polar', THR: 'polar', ASN: 'polar', GLN: 'polar',
  LYS: 'positive', ARG: 'positive', HIS: 'positive', ASP: 'negative', GLU: 'negative',
};
const CLASS_STYLE: Record<ResClass, { fill: string; label: string }> = {
  hydrophobic: { fill: '#cfe8c8', label: 'Hydrophobic residue' },
  aromatic: { fill: '#f7d9a8', label: 'Aromatic residue' },
  polar: { fill: '#d6c8ea', label: 'Polar residue' },
  positive: { fill: '#c6dcf3', label: 'Positive residue' },
  negative: { fill: '#f3c6c6', label: 'Negative residue' },
  other: { fill: '#dddddd', label: 'Metal ion or other' },
};
const ELEMENT_COLOR: Record<string, string> = { N: '#1f4fd6', O: '#d62728', S: '#9a7b00', P: '#c76b00', F: '#2e8b57', Cl: '#2e8b57', Br: '#8b3a1a', I: '#6a3d9a' };

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const f1 = (v: number) => (Math.round(v * 10) / 10).toString();
const FONT = 'Helvetica, Arial, sans-serif';

interface Node { key: string; label: string; chain: string; cls: ResClass; items: Interaction[]; tx: number; ty: number; x: number; y: number; r: number }

export function interactionMap(lig: MapLigand, interactions: Interaction[], opts: MapOptions = {}): MapResult {
  const gap = opts.gap ?? 8;
  // ---- ligand in drawing coordinates (y down), bonds about 38 px
  const lens = lig.bonds.map((b) => Math.hypot(lig.atoms[b.a]!.x - lig.atoms[b.b]!.x, lig.atoms[b.a]!.y - lig.atoms[b.b]!.y)).filter((l) => l > 0.1).sort((a, b) => a - b);
  const unit = lens.length ? lens[Math.floor(lens.length / 2)]! : 1.5;
  const s = 38 / unit;
  const P = lig.atoms.map((a) => ({ x: a.x * s, y: -a.y * s, symbol: a.symbol }));
  const cx = P.length ? (Math.min(...P.map((p) => p.x)) + Math.max(...P.map((p) => p.x))) / 2 : 0;
  const cy = P.length ? (Math.min(...P.map((p) => p.y)) + Math.max(...P.map((p) => p.y))) / 2 : 0;
  for (const p of P) { p.x -= cx; p.y -= cy; }
  const halfW = Math.max(40, ...P.map((p) => Math.abs(p.x)));
  const halfH = Math.max(40, ...P.map((p) => Math.abs(p.y)));

  // ---- one node per residue
  const nodes = new Map<string, Node>();
  for (const it of interactions) {
    const k = `${it.residue.asym}|${it.residue.resSeq}|${it.residue.ins}|${it.residue.resName}`;
    let n = nodes.get(k);
    if (!n) {
      n = { key: k, label: interactionResidueLabel(it.residue), chain: it.residue.chain, cls: CLASS_OF[it.residue.resName] ?? 'other', items: [], tx: 0, ty: 0, x: 0, y: 0, r: 27 };
      nodes.set(k, n);
    }
    n.items.push(it);
  }
  const anchorOf = (it: Interaction): { x: number; y: number } => {
    const pts = it.ligandIdx.map((i) => P[i]).filter((p): p is NonNullable<typeof p> => !!p);
    if (!pts.length) return { x: 0, y: 0 };
    return { x: pts.reduce((a, p) => a + p.x, 0) / pts.length, y: pts.reduce((a, p) => a + p.y, 0) / pts.length };
  };
  const list = [...nodes.values()];
  // target: outside the ligand, in the direction its interactions leave it
  const ringA = halfW + 95, ringB = halfH + 95;
  list.forEach((n, i) => {
    const a = n.items.map(anchorOf);
    const ax = a.reduce((t, p) => t + p.x, 0) / a.length, ay = a.reduce((t, p) => t + p.y, 0) / a.length;
    let th = Math.atan2(ay / (halfH || 1), ax / (halfW || 1));
    if (Math.hypot(ax, ay) < 1) th = (2 * Math.PI * i) / Math.max(1, list.length);
    n.tx = ringA * Math.cos(th); n.ty = ringB * Math.sin(th);
    n.x = n.tx; n.y = n.ty;
  });
  // relaxation: nodes repel each other and keep clear of the ligand atoms; a weak spring holds them near their target
  const atomClear = 30;
  for (let it = 0; it < 400; it++) {
    const step = 0.6 * (1 - it / 400) + 0.05;
    for (let i = 0; i < list.length; i++) {
      const a = list[i]!;
      let fx = (a.tx - a.x) * 0.04, fy = (a.ty - a.y) * 0.04;
      for (let j = 0; j < list.length; j++) {
        if (i === j) continue;
        const b = list[j]!;
        let dx = a.x - b.x, dy = a.y - b.y;
        let d = Math.hypot(dx, dy);
        if (d < 1e-6) { dx = Math.cos(i + 1); dy = Math.sin(i + 1); d = 1; }
        const min = a.r + b.r + gap;
        if (d < min) { fx += (dx / d) * (min - d); fy += (dy / d) * (min - d); }
      }
      for (const p of P) {
        const dx = a.x - p.x, dy = a.y - p.y;
        const d = Math.hypot(dx, dy);
        const min = a.r + atomClear;
        if (d < min && d > 1e-6) { fx += (dx / d) * (min - d); fy += (dy / d) * (min - d); }
      }
      a.x += fx * step; a.y += fy * step;
    }
  }
  // last: separation only (no spring), so a crowded map never leaves two circles touching
  for (let it = 0; it < 300; it++) {
    let moved = false;
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const a = list[i]!, b = list[j]!;
      let dx = b.x - a.x, dy = b.y - a.y;
      let d = Math.hypot(dx, dy);
      if (d < 1e-6) { dx = 1; dy = 0; d = 1; }
      const min = a.r + b.r + 2;
      if (d < min) { const push = (min - d) / 2 + 0.01; a.x -= (dx / d) * push; a.y -= (dy / d) * push; b.x += (dx / d) * push; b.y += (dy / d) * push; moved = true; }
    }
    if (!moved) break;
  }

  // ---- bounds
  const pad = 36;
  const xs = [...P.map((p) => p.x), ...list.flatMap((n) => [n.x - n.r, n.x + n.r])];
  const ys = [...P.map((p) => p.y), ...list.flatMap((n) => [n.y - n.r, n.y + n.r])];
  let minX = Math.min(...xs, -halfW) - pad, maxX = Math.max(...xs, halfW) + pad;
  const minYBody = Math.min(...ys, -halfH) - pad, maxYBody = Math.max(...ys, halfH) + pad;

  // ---- legend rows
  const kindsShown = [...new Set(interactions.map((i) => i.kind))].sort((a, b) => Object.keys(KIND_STYLE).indexOf(a) - Object.keys(KIND_STYLE).indexOf(b)) as InteractionKind[];
  const classesShown = [...new Set(list.map((n) => n.cls))];
  const legendItems = kindsShown.length + classesShown.length;
  const colW = 190;
  const bodyW = maxX - minX;
  const cols = Math.max(1, Math.min(4, Math.floor(Math.max(bodyW, 380) / colW)));
  const legendRows = Math.ceil(legendItems / cols);
  const titleH = (opts.title ? 28 : 0) + (opts.subtitle ? 20 : 0) + (opts.title || opts.subtitle ? 8 : 0);
  if (bodyW < cols * colW) { const extra = (cols * colW - bodyW) / 2; minX -= extra; maxX += extra; }
  const width = Math.ceil(maxX - minX);
  const legendH = legendRows ? legendRows * 24 + 24 : 0;
  const height = Math.ceil(titleH + (maxYBody - minYBody) + legendH);
  const ox = -minX, oy = titleH - minYBody; // drawing -> svg coordinates

  const out: string[] = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="${FONT}">`);
  out.push(`<rect width="${width}" height="${height}" fill="#ffffff"/>`);
  let ty = 0;
  if (opts.title) { ty += 22; out.push(`<text x="${f1(width / 2)}" y="${ty}" text-anchor="middle" font-size="18" font-weight="700" fill="#111">${esc(opts.title)}</text>`); ty += 6; }
  if (opts.subtitle) { ty += 18; out.push(`<text x="${f1(width / 2)}" y="${ty}" text-anchor="middle" font-size="12.5" fill="#444">${esc(opts.subtitle)}</text>`); }
  out.push(`<g transform="translate(${f1(ox)} ${f1(oy)})">`);

  // lines first (under everything)
  const edgeCount = new Map<string, number>();
  let lines = 0;
  const drawn: string[] = [];
  const labels: string[] = [];
  for (const n of list) {
    n.items.forEach((it) => {
      const a = anchorOf(it);
      const k = `${n.key}|${f1(a.x)},${f1(a.y)}`;
      const seen = edgeCount.get(k) ?? 0;
      edgeCount.set(k, seen + 1);
      let dx = n.x - a.x, dy = n.y - a.y;
      const d = Math.hypot(dx, dy) || 1;
      dx /= d; dy /= d;
      const off = (seen % 2 === 0 ? 1 : -1) * Math.ceil(seen / 2) * 5; // parallel lines do not sit on each other
      const nx = -dy * off, ny = dx * off;
      const sym = it.ligandIdx.length === 1 ? P[it.ligandIdx[0]!]?.symbol : undefined;
      const start = it.ligandIdx.length === 1 && sym && sym !== 'C' ? 10 : it.ligandIdx.length === 1 ? 3 : 0;
      const x1 = a.x + dx * start + nx, y1 = a.y + dy * start + ny;
      const x2 = n.x - dx * (n.r + 1) + nx, y2 = n.y - dy * (n.r + 1) + ny;
      const st = KIND_STYLE[it.kind];
      drawn.push(`<line x1="${f1(x1)}" y1="${f1(y1)}" x2="${f1(x2)}" y2="${f1(y2)}" stroke="${st.color}" stroke-width="${st.width}" ${st.dash ? `stroke-dasharray="${st.dash}" ` : ''}stroke-linecap="round" data-kind="${it.kind}"/>`);
      if (it.ligandIdx.length > 1) drawn.push(`<circle cx="${f1(a.x)}" cy="${f1(a.y)}" r="4" fill="${st.color}" opacity="0.85"/>`);
      const along = [0.5, 0.3, 0.7, 0.4, 0.6][seen % 5]!; // lines from the same spot put their number at different points along the line
      const mx = x1 + (x2 - x1) * along, my = y1 + (y2 - y1) * along;
      labels.push(`<text x="${f1(mx)}" y="${f1(my + 4)}" text-anchor="middle" font-size="11.5" font-weight="600" fill="#111" stroke="#ffffff" stroke-width="3.5" paint-order="stroke" stroke-linejoin="round">${it.distance.toFixed(1)}</text>`);
      lines++;
    });
  }
  out.push(...drawn);

  // ligand: halo on atoms that interact, bonds, then hetero-atom labels
  const involved = new Map<number, string>();
  for (const n of list) for (const it of n.items) for (const i of it.ligandIdx) if (!involved.has(i)) involved.set(i, KIND_STYLE[it.kind].color);
  for (const [i, color] of involved) { const p = P[i]; if (p) out.push(`<circle cx="${f1(p.x)}" cy="${f1(p.y)}" r="11" fill="${color}" opacity="0.28"/>`); }
  for (const b of lig.bonds) {
    const A = P[b.a], B = P[b.b];
    if (!A || !B) continue;
    const dx = B.x - A.x, dy = B.y - A.y, d = Math.hypot(dx, dy) || 1;
    const px = (-dy / d), py = (dx / d);
    const line = (o: number, dash = '') => `<line x1="${f1(A.x + px * o)}" y1="${f1(A.y + py * o)}" x2="${f1(B.x + px * o)}" y2="${f1(B.y + py * o)}" stroke="#2b2b2b" stroke-width="2" stroke-linecap="round"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`;
    if (b.order >= 3) out.push(line(-3.2), line(0), line(3.2));
    else if (b.order === 2) out.push(line(-2.6), line(2.6));
    else if (b.aromatic || b.order === 1.5) out.push(line(-2.6), line(2.6, '4 3'));
    else out.push(line(0));
  }
  P.forEach((p) => {
    if (p.symbol === 'C' || p.symbol === 'H') return;
    out.push(`<circle cx="${f1(p.x)}" cy="${f1(p.y)}" r="9" fill="#ffffff"/>`);
    out.push(`<text x="${f1(p.x)}" y="${f1(p.y + 5)}" text-anchor="middle" font-size="15" font-weight="700" fill="${ELEMENT_COLOR[p.symbol] ?? '#333'}">${esc(p.symbol)}</text>`);
  });
  out.push(...labels);

  // residue nodes
  for (const n of list) {
    const st = CLASS_STYLE[n.cls];
    out.push(`<circle cx="${f1(n.x)}" cy="${f1(n.y)}" r="${n.r}" fill="${st.fill}" stroke="#444" stroke-width="1.6" data-residue="${esc(n.label)}"/>`);
    out.push(`<text x="${f1(n.x)}" y="${f1(n.y - 1)}" text-anchor="middle" font-size="13" font-weight="700" fill="#111">${esc(n.label)}</text>`);
    out.push(`<text x="${f1(n.x)}" y="${f1(n.y + 12)}" text-anchor="middle" font-size="10.5" fill="#333">chain ${esc(n.chain)}</text>`);
  }
  out.push('</g>');

  // legend
  if (legendItems) {
    const lx0 = (width - cols * colW) / 2 + 6;
    const ly0 = height - legendH + 20;
    const items: string[] = [];
    kindsShown.forEach((k, i) => {
      const x = lx0 + (i % cols) * colW, y = ly0 + Math.floor(i / cols) * 24;
      const st = KIND_STYLE[k];
      items.push(`<line x1="${f1(x)}" y1="${f1(y)}" x2="${f1(x + 34)}" y2="${f1(y)}" stroke="${st.color}" stroke-width="${st.width}" ${st.dash ? `stroke-dasharray="${st.dash}" ` : ''}stroke-linecap="round"/>`);
      items.push(`<text x="${f1(x + 42)}" y="${f1(y + 4)}" font-size="12" fill="#222">${esc(KIND_LABEL[k])}</text>`);
    });
    classesShown.forEach((c, j) => {
      const i = kindsShown.length + j;
      const x = lx0 + (i % cols) * colW, y = ly0 + Math.floor(i / cols) * 24;
      items.push(`<circle cx="${f1(x + 10)}" cy="${f1(y)}" r="8" fill="${CLASS_STYLE[c].fill}" stroke="#444" stroke-width="1.2"/>`);
      items.push(`<text x="${f1(x + 26)}" y="${f1(y + 4)}" font-size="12" fill="#222">${esc(CLASS_STYLE[c].label)}</text>`);
    });
    out.push(...items);
  }
  out.push('</svg>');
  return { svg: out.join('\n'), width, height, nodes: list.map((n) => ({ label: n.label, x: n.x, y: n.y, r: n.r })), lines };
}
