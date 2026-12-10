/** Pose validity checks (PoseBusters) through the optional local service. The viewer works without it; this says what is missing. */

export interface PoseCheck {
  version: string | null;
  passed: number;
  total: number;
  all_passed: boolean;
  checks: { id: string; label: string; ok: boolean }[];
  metrics: { smallest_distance_protein: number | null; clashes_protein: number; volume_overlap_protein: number | null; energy_ratio: number | null };
}

export type PoseCheckOutcome = { ok: true; result: PoseCheck } | { ok: false; message: string };

export async function checkPose(serviceUrl: string | null, proteinPdb: string, ligandMolblock: string, timeoutMs = 60_000): Promise<PoseCheckOutcome> {
  if (!serviceUrl) return { ok: false, message: 'The pose check (PoseBusters) uses the local service, which is switched off (?numbering=off).' };
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(`${serviceUrl.replace(/\/$/, '')}/v1/posebusters`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, signal: ctl.signal,
      body: JSON.stringify({ protein_pdb: proteinPdb, ligand_molblock: ligandMolblock }),
    });
    if (res.status === 503) return { ok: false, message: 'The local service has no PoseBusters. Install it with: uv pip install posebusters' };
    if (res.status === 404) return { ok: false, message: 'The local service is older than this viewer and has no pose check; restart it from services/numbering.' };
    if (!res.ok) {
      let detail = '';
      try { detail = ((await res.json()) as { detail?: unknown }).detail as string; } catch { /* no body */ }
      return { ok: false, message: `The pose check could not run: ${typeof detail === 'string' && detail ? detail : `service answered ${res.status}`}` };
    }
    return { ok: true, result: (await res.json()) as PoseCheck };
  } catch (e) {
    const timedOut = e instanceof DOMException && e.name === 'AbortError';
    return { ok: false, message: timedOut ? 'The pose check took too long and was stopped.' : 'The pose check needs the local service, which is not running (see Home).' };
  } finally {
    clearTimeout(timer);
  }
}
