import type { TermNode } from './evaluate';

/** Structural subset of @vizu/chem's ProtacSplit (kept structural so this package needs no chem dependency). */
export interface PartsSource {
  status: string;
  e3?: { family: string };
  parts: { role: string; atoms: number[] }[];
  exitVectors: { from: number; to: number }[];
}

const ROLE_BY_NAME: Record<string, string> = {
  linker: 'linker',
  warhead: 'warhead',
  e3: 'e3-ligand',
  'e3-ligand': 'e3-ligand',
  e3ligand: 'e3-ligand',
  cap: 'e3-cap',
  'e3-cap': 'e3-cap',
};

/**
 * Resolves `protac:linker | warhead | e3 | cap | exit` against a splitter result.
 * `protac:e3[CRBN]` additionally requires the recognised E3 family to match (else empty + a clear message).
 */
export function protacTerm(split: PartsSource): (t: TermNode) => Set<number> | string {
  return (t) => {
    if (t.ns !== 'protac') return `Unknown namespace "${t.ns}:" (available: protac)`;
    if (split.status !== 'ok') return `This molecule has no PROTAC parts (splitter status: ${split.status})`;
    if (t.name === 'exit') return new Set(split.exitVectors.flatMap((v) => [v.from, v.to]));
    const role = ROLE_BY_NAME[t.name];
    if (!role) return `Unknown PROTAC part "${t.name}" (available: linker, warhead, e3, cap, exit)`;
    if (t.qualifier && role === 'e3-ligand' && split.e3?.family.toLowerCase() !== t.qualifier.toLowerCase()) {
      return `E3 ligand is ${split.e3?.family ?? 'unknown'}, not ${t.qualifier}`;
    }
    return new Set(split.parts.filter((p) => p.role === role).flatMap((p) => p.atoms));
  };
}
