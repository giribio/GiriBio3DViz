/**
 * The protein around a ligand as PDB text, for tools that read files (PoseBusters).
 * Whole residues are written when any atom of them lies within `radius` Å of the ligand; waters and other ligands are left out.
 * Coordinates come straight from the loaded structure; nothing is added (no hydrogens).
 */
import type { AtomTable } from '@vizu/select';

const pad = (s: string, n: number) => s.slice(0, n).padEnd(n);
const rpad = (s: string, n: number) => s.slice(-n).padStart(n);

export interface PocketPdb { pdb: string; atoms: number; residues: number }

export function pocketPdb(t: AtomTable, ligandAtoms: number[], radius = 20): PocketPdb {
  const lig = ligandAtoms.filter((i) => i < t.n);
  const r2 = radius * radius;
  // residues with an atom near the ligand (a coarse grid keeps this quick on large complexes)
  const cell = radius;
  const key = (x: number, y: number, z: number) => `${Math.floor(x / cell)},${Math.floor(y / cell)},${Math.floor(z / cell)}`;
  const grid = new Map<string, number[]>();
  for (const i of lig) { const k = key(t.x[i]!, t.y[i]!, t.z[i]!); (grid.get(k) ?? grid.set(k, []).get(k)!).push(i); }
  const wanted = new Set<string>();
  const rkey = (i: number) => `${t.asym[i]}|${t.resSeq[i]}|${t.ins[i]}`;
  for (let i = 0; i < t.n; i++) {
    if (t.kind[i] !== 'polymer') continue;
    const cx = Math.floor(t.x[i]! / cell), cy = Math.floor(t.y[i]! / cell), cz = Math.floor(t.z[i]! / cell);
    let hit = false;
    for (let dx = -1; dx <= 1 && !hit; dx++) for (let dy = -1; dy <= 1 && !hit; dy++) for (let dz = -1; dz <= 1 && !hit; dz++) {
      for (const j of grid.get(`${cx + dx},${cy + dy},${cz + dz}`) ?? []) {
        const ddx = t.x[i]! - t.x[j]!, ddy = t.y[i]! - t.y[j]!, ddz = t.z[i]! - t.z[j]!;
        if (ddx * ddx + ddy * ddy + ddz * ddz <= r2) { hit = true; break; }
      }
    }
    if (hit) wanted.add(rkey(i));
  }
  const lines: string[] = [];
  const residues = new Set<string>();
  let serial = 0;
  for (let i = 0; i < t.n; i++) {
    if (t.kind[i] !== 'polymer' || !wanted.has(rkey(i))) continue;
    serial++;
    residues.add(rkey(i));
    const el = t.element[i]!;
    const nm = t.atomName[i]!;
    const name = el.length === 1 && nm.length < 4 ? ` ${pad(nm, 3)}` : pad(nm, 4);
    const f = (v: number) => rpad(v.toFixed(3), 8);
    lines.push(`ATOM  ${rpad(String(serial % 100000), 5)} ${name} ${rpad(t.resName[i]!, 3)} ${(t.chain[i] ?? 'A').slice(0, 1) || 'A'}${rpad(String(t.resSeq[i]), 4)}${pad(t.ins[i] ?? '', 1) || ' '}   ${f(t.x[i]!)}${f(t.y[i]!)}${f(t.z[i]!)}  1.00  0.00          ${rpad(el.length > 1 ? el[0]!.toUpperCase() + el.slice(1).toLowerCase() : el.toUpperCase(), 2)}`);
  }
  lines.push('END');
  return { pdb: lines.join('\n') + '\n', atoms: serial, residues: residues.size };
}
