/**
 * SMILES -> 3D conformers through the local service (services/numbering, endpoint /v1/embed3d).
 * RDKit's browser build cannot embed, so this is the one chemistry step that needs the service. The molecule is
 * sent to the URL you configure (default: your own machine) and nowhere else.
 */
export interface Conformer {
  /** V2000 molfile, heavy atoms in the same order as the SMILES (RDKit atom i = 3D atom i) */
  molblock: string;
  /** force-field energy, kcal/mol, and relative to the best conformer */
  energy: number;
  rel_energy: number;
  converged: boolean;
}

export interface Embed3dResult {
  heavy_atoms: number;
  forcefield: 'MMFF94' | 'UFF';
  seed: number;
  /** lowest energy first */
  conformers: Conformer[];
  notes: string[];
}

export type Embed3dFailure = 'unreachable' | 'timeout' | 'rejected' | 'bad-response';
export class Embed3dError extends Error {
  constructor(public readonly kind: Embed3dFailure, message: string) {
    super(message);
    this.name = 'Embed3dError';
  }
}

export async function embed3d(serviceUrl: string, smiles: string, conformers = 10, timeoutMs = 60_000): Promise<Embed3dResult> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetch(`${serviceUrl.replace(/\/$/, '')}/v1/embed3d`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ smiles, conformers }), signal: ctl.signal,
    });
  } catch (e) {
    if (ctl.signal.aborted) throw new Embed3dError('timeout', 'Generating 3D structures took too long. Try a smaller molecule or fewer conformers.');
    throw new Embed3dError('unreachable', `The 3D generation service at ${serviceUrl} is not reachable. Start it (see services/numbering/README.md) or paste a mol/SDF block that already has 3D coordinates.`);
  } finally {
    clearTimeout(timer);
  }
  if (res.status === 422) {
    const body = (await res.json().catch(() => ({}))) as { detail?: unknown };
    throw new Embed3dError('rejected', typeof body.detail === 'string' ? body.detail : 'The service could not build 3D coordinates for this molecule.');
  }
  if (!res.ok) throw new Embed3dError('bad-response', `The 3D generation service answered with an error (HTTP ${res.status}).`);
  const r = (await res.json()) as Embed3dResult;
  if (!Array.isArray(r?.conformers) || !r.conformers.length) throw new Embed3dError('bad-response', 'The 3D generation service returned no conformers.');
  return r;
}
