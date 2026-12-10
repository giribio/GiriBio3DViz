/**
 * Antibody numbering client. The numbering itself (ANARCI) runs in services/numbering; this package only
 * knows the HTTP contract, so any engine that honours it can be swapped in (see that service's README for
 * why the engine is a separate, separately licensed install).
 */

export const SCHEMES = ['imgt', 'kabat', 'chothia', 'martin', 'aho'] as const;
export type Scheme = (typeof SCHEMES)[number];
export const SCHEME_LABEL: Record<Scheme, string> = { imgt: 'IMGT', kabat: 'Kabat', chothia: 'Chothia', martin: 'Martin', aho: 'AHo (numbering only, no CDRs)' };

export const REGIONS = ['FR1', 'CDR1', 'FR2', 'CDR2', 'FR3', 'CDR3', 'FR4'] as const;
export type Region = (typeof REGIONS)[number];
export const CDRS: Region[] = ['CDR1', 'CDR2', 'CDR3'];

export interface NumberedResidue {
  /** 0-based index into the submitted sequence */
  i: number;
  /** position label in the scheme, e.g. "27" or "111A" */
  p: string;
  a: string;
  r: Region;
}

export type ChainType = 'H' | 'K' | 'L' | 'A' | 'B' | 'D' | 'G';
export const isTcr = (t: ChainType) => t === 'A' || t === 'B' || t === 'D' || t === 'G';

export interface NumberedDomain {
  /** H heavy, K kappa light, L lambda light; T-cell receptor V domains: A alpha, B beta, D delta, G gamma (IMGT numbering only) */
  chain_type: ChainType;
  /** species of the best-matching model, not necessarily the true origin */
  species: string;
  scheme: Scheme;
  seq_start: number;
  seq_end: number;
  bitscore: number;
  evalue: number;
  residues: NumberedResidue[];
  regions: Partial<Record<Region, { start: number; end: number; sequence: string }>>;
}

export interface NumberedSequence { id: string; length: number; domains: NumberedDomain[] }
export interface EngineInfo { name: string; version: string; hmmer?: string; schemes: Scheme[]; note?: string }
export interface NumberResponse { engine: EngineInfo; scheme: Scheme; results: NumberedSequence[] }

export type NumberingFailure = 'unreachable' | 'timeout' | 'bad-request' | 'server' | 'bad-response';
export class NumberingError extends Error {
  constructor(public readonly kind: NumberingFailure, message: string) {
    super(message);
    this.name = 'NumberingError';
  }
}

export interface ClientOptions {
  timeoutMs?: number;
  /** injectable for tests */
  fetchImpl?: typeof fetch;
}

export class NumberingClient {
  private readonly base: string;
  private readonly timeoutMs: number;
  private readonly f: typeof fetch;

  constructor(baseUrl: string, opts: ClientOptions = {}) {
    this.base = baseUrl.replace(/\/+$/, '');
    this.timeoutMs = opts.timeoutMs ?? 15_000;
    this.f = opts.fetchImpl ?? ((...a) => fetch(...a));
  }

  get url() { return this.base; }

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), this.timeoutMs);
    let res: Response;
    try {
      res = await this.f(`${this.base}${path}`, { ...init, signal: ctl.signal });
    } catch (e) {
      if ((e as Error)?.name === 'AbortError') throw new NumberingError('timeout', `The numbering service at ${this.base} did not answer within ${Math.round(this.timeoutMs / 1000)} s.`);
      throw new NumberingError('unreachable', `The numbering service at ${this.base} could not be reached. Is it running?`);
    } finally {
      clearTimeout(timer);
    }
    if (res.status === 422 || res.status === 400) {
      let detail = '';
      try { detail = ((await res.json()) as { detail?: unknown }).detail?.toString() ?? ''; } catch { /* no body */ }
      throw new NumberingError('bad-request', detail || 'The numbering service rejected the request.');
    }
    if (!res.ok) throw new NumberingError('server', `The numbering service failed (HTTP ${res.status}).`);
    try {
      return (await res.json()) as T;
    } catch {
      throw new NumberingError('bad-response', 'The numbering service returned something that is not JSON.');
    }
  }

  health() { return this.request<{ ok: boolean; engine: EngineInfo }>('/v1/health'); }

  async number(sequences: { id: string; sequence: string }[], scheme: Scheme = 'imgt'): Promise<NumberResponse> {
    const r = await this.request<NumberResponse>('/v1/number', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sequences, scheme }),
    });
    if (!Array.isArray(r?.results)) throw new NumberingError('bad-response', 'The numbering service response had no results.');
    return r;
  }
}

/**
 * Cheap pre-filter so we only bother the service with chains that could be a V domain:
 * the conserved Cys, then a Trp 11-25 residues later (FR2), and a J-region WGxG/FGxG near the end of the domain.
 * This only decides whether to ASK; the service decides what the chain is.
 */
export function looksLikeVDomain(seq: string): boolean {
  if (seq.length < 90) return false;
  const s = seq.toUpperCase();
  const cw = /C[A-Z]{8,25}W/.test(s.slice(0, 140));
  const j = /[WF]G.G/.test(s.slice(85, 200));
  return cw && j;
}

const DOMAIN_NAMES: Record<ChainType, string> = { H: 'VH', K: 'VL (kappa)', L: 'VL (lambda)', A: 'TCR Vα', B: 'TCR Vβ', D: 'TCR Vδ', G: 'TCR Vγ' };
export const domainName = (d: Pick<NumberedDomain, 'chain_type'>) => DOMAIN_NAMES[d.chain_type];
/** letter used in CDR names: CDR-H3, CDR-L1, CDR-α3 */
export const cdrLetter = (t: ChainType) => ({ H: 'H', K: 'L', L: 'L', A: 'α', B: 'β', D: 'δ', G: 'γ' })[t];

export const regionResidues = (d: NumberedDomain, region: Region): NumberedResidue[] => d.residues.filter((r) => r.r === region);

export const regionSequence = (d: NumberedDomain, region: Region): string => d.regions[region]?.sequence ?? '';

/** "CDR-H3" style label: CDR1/2/3 of a heavy or light domain */
export const cdrLabel = (d: Pick<NumberedDomain, 'chain_type'>, region: Region) => region.replace('CDR', `CDR-${cdrLetter(d.chain_type)}`);
export * from './liabilities';
