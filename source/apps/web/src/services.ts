/**
 * The optional local service (antibody numbering, SMILES to 3D, server-rendered stills). The viewer works without it;
 * this module only finds out whether it is running, so the interface can SAY what is missing instead of hiding features.
 */
export interface ServiceState {
  /** the probe has finished */
  checked: boolean;
  up: boolean;
  /** the address that was probed; null when the service is switched off with ?numbering=off */
  url: string | null;
  features: { numbering: boolean; embed3d: boolean; render: boolean; posebusters: boolean };
  /** not answering yet, and another check is coming (a service that is still starting) */
  retrying?: boolean;
}

export const START_COMMAND = 'cd services/numbering  &&  .venv/Scripts/python.exe -m uvicorn vizu_numbering.app:app --host 127.0.0.1 --port 8765';

export const initialServiceState = (url: string | null): ServiceState => ({ checked: false, up: false, url, features: { numbering: false, embed3d: false, render: false, posebusters: false } });

export async function probeServices(url: string | null, timeoutMs = 1500): Promise<ServiceState> {
  const base = initialServiceState(url);
  if (!url) return { ...base, checked: true };
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(`${url.replace(/\/$/, '')}/v1/health`, { signal: ctl.signal });
    if (!res.ok) return { ...base, checked: true };
    const body = (await res.json()) as { ok?: boolean; features?: Partial<ServiceState['features']> };
    return { checked: true, up: body.ok === true, url, features: { numbering: !!body.features?.numbering, embed3d: !!body.features?.embed3d, render: !!body.features?.render, posebusters: !!body.features?.posebusters } };
  } catch {
    return { ...base, checked: true };
  } finally {
    clearTimeout(timer);
  }
}

/** one line per capability for the home screen and the palette */
export function describeServices(s: ServiceState): { key: string; label: string; ok: boolean; detail: string }[] {
  const why = !s.checked ? 'checking…' : s.url === null ? 'switched off (?numbering=off)' : s.up ? '' : s.retrying ? 'the local service is not running (checking again…)' : 'the local service is not running';
  return [
    { key: 'numbering', label: 'Antibody numbering', ok: s.up && s.features.numbering, detail: s.up && s.features.numbering ? 'running' : why || 'not offered by this service' },
    { key: 'embed3d', label: 'SMILES to 3D', ok: s.up && s.features.embed3d, detail: s.up && s.features.embed3d ? 'running' : why || 'not offered by this service' },
    { key: 'posebusters', label: 'Pose check (PoseBusters)', ok: s.up && s.features.posebusters, detail: s.up && s.features.posebusters ? 'running' : s.up ? 'not installed in the service (uv pip install posebusters)' : why },
    { key: 'render', label: 'Picture when 3D is unavailable', ok: s.up && s.features.render, detail: s.up && s.features.render ? 'running' : s.up ? 'the service has no viewer address (set VIZU_VIEWER_URL)' : why },
  ];
}

export interface ServiceWatch {
  /** start checking (once; later calls do nothing) */
  start(): void;
  /** check now, and keep checking for a while if it does not answer */
  recheck(): void;
}

/**
 * Keep the picture of the service honest: a service that is still starting does not answer the first check, so while it is
 * down the check is repeated after 2, 4, 8 and 16 s (`retrying` is true meanwhile), again when the person comes back to the tab,
 * and whenever recheck() is called (the "Check again" button). It stops as soon as the service answers.
 */
export function watchServices(url: string | null, onChange: (s: ServiceState) => void, delays: number[] = [2000, 4000, 8000, 16000],
  probe: (url: string | null) => Promise<ServiceState> = probeServices): ServiceWatch {
  let started = false;
  let run = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let last: ServiceState | null = null;
  const check = async (attempt: number, id: number) => {
    const s = await probe(url);
    if (id !== run) return; // a newer recheck took over
    const more = !s.up && s.url !== null && attempt < delays.length;
    last = { ...s, retrying: more };
    onChange(last);
    if (more) timer = setTimeout(() => void check(attempt + 1, id), delays[attempt]);
  };
  const recheck = () => {
    clearTimeout(timer);
    started = true;
    const id = ++run;
    if (last) onChange({ ...last, retrying: url !== null });
    void check(0, id);
  };
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => { if (started && document.visibilityState === 'visible' && last && !last.up && last.url !== null) recheck(); });
  }
  return { start: () => { if (!started) recheck(); }, recheck };
}
