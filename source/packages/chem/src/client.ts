import type { AnalyzeRequest, AnalyzeResult } from './analyze';
import type { ChemRequest, ChemResponse } from './worker';
import type { DepictOptions, MolInput, MolReport, SmartsResult } from './types';

type Distribute<T> = T extends unknown ? Omit<T, 'id'> : never;
type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void };

/**
 * Promise API over the RDKit worker. One worker, lazy WASM load on first call.
 * Self-healing: if the WASM module traps, the worker is discarded and the next
 * call starts a fresh one (restarting inside the same worker is impossible).
 */
export class ChemClient {
  private worker: Worker | null = null;
  private nextId = 1;
  private pending = new Map<number, Pending>();
  private disposed = false;
  /** how many times the worker had to be replaced after a WASM trap (for diagnostics) */
  restarts = 0;

  private ensureWorker(): Worker {
    if (this.disposed) throw new Error('ChemClient disposed');
    if (this.worker) return this.worker;
    const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent<ChemResponse>) => {
      if (w !== this.worker) return; // stale worker
      const p = this.pending.get(e.data.id);
      if (!p) return;
      this.pending.delete(e.data.id);
      if (e.data.ok) return p.resolve(e.data.result);
      p.reject(new Error(e.data.error));
      if (e.data.fatal) this.replaceWorker(`chemistry engine crashed (${e.data.error})`);
    };
    // A worker that fails to start (e.g. WASM blocked by CSP) must reject callers, not hang them.
    w.onerror = (e) => this.replaceWorker(`Chemistry worker failed: ${e.message || 'unknown error'}`);
    this.worker = w;
    return w;
  }

  /** Drop the broken worker, fail whatever was waiting on it, and let the next call make a new one. */
  private replaceWorker(reason: string) {
    this.worker?.terminate();
    this.worker = null;
    this.restarts++;
    const err = new Error(reason);
    for (const p of this.pending.values()) p.reject(err);
    this.pending.clear();
  }

  private call<T>(req: Distribute<ChemRequest>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      try {
        const w = this.ensureWorker();
        const id = this.nextId++;
        this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
        w.postMessage({ ...req, id });
      } catch (e) {
        reject(e as Error);
      }
    });
  }

  init() { return this.call<{ version: string }>({ method: 'init' }); }
  /** perceive + PROTAC split + optional selection + coloured 2D depiction, in one worker round trip */
  analyze(req: AnalyzeRequest) { return this.call<AnalyzeResult>({ method: 'analyze', ...req }); }
  perceive(input: MolInput) { return this.call<MolReport>({ method: 'perceive', input }); }
  matchSmarts(input: MolInput, smarts: string) { return this.call<SmartsResult>({ method: 'matchSmarts', input, smarts }); }
  depict(input: MolInput, opts?: DepictOptions) { return this.call<string | null>({ method: 'depict', input, opts }); }
  /** a clean 2D layout of the molecule, one [x, y] per atom in atom order (null when it cannot be read) */
  layout2d(input: MolInput) { return this.call<[number, number][] | null>({ method: 'layout2d', input }); }

  dispose() {
    this.disposed = true;
    const err = new Error('ChemClient disposed');
    for (const p of this.pending.values()) p.reject(err);
    this.pending.clear();
    this.worker?.terminate();
    this.worker = null;
  }
}
