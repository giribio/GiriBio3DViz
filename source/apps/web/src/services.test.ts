import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initialServiceState, watchServices, type ServiceState } from './services';

const URL = 'http://127.0.0.1:8765';
const down = (): ServiceState => ({ ...initialServiceState(URL), checked: true });
const up = (): ServiceState => ({ ...down(), up: true, features: { numbering: true, embed3d: true, render: false, posebusters: true } });
/** a probe that answers down `n` times, then up */
const probeUpAfter = (n: number) => { let calls = 0; const f = vi.fn(async () => (++calls > n ? up() : down())); return f; };
const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

describe('watchServices', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('a service that is still starting is found once it answers, without a reload', async () => {
    const probe = probeUpAfter(2);
    const seen: ServiceState[] = [];
    watchServices(URL, (s) => seen.push(s), [2000, 4000, 8000], probe).start();
    await flush();
    expect(seen.at(-1)).toMatchObject({ up: false, retrying: true });
    await vi.advanceTimersByTimeAsync(2000);
    expect(seen.at(-1)).toMatchObject({ up: false, retrying: true });
    await vi.advanceTimersByTimeAsync(4000);
    expect(seen.at(-1)).toMatchObject({ up: true, retrying: false });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(probe).toHaveBeenCalledTimes(3); // stops as soon as it answers
  });

  it('gives up after the last retry and says it is no longer checking', async () => {
    const probe = probeUpAfter(99);
    const seen: ServiceState[] = [];
    watchServices(URL, (s) => seen.push(s), [1000, 1000], probe).start();
    await flush();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(probe).toHaveBeenCalledTimes(3);
    expect(seen.at(-1)).toMatchObject({ up: false, retrying: false });
  });

  it('"Check again" checks at once and restarts the retries; start() runs only once', async () => {
    const probe = probeUpAfter(99);
    const w = watchServices(URL, () => {}, [1000], probe);
    w.start(); w.start();
    await flush();
    expect(probe).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5000);
    expect(probe).toHaveBeenCalledTimes(2);
    w.recheck();
    await flush();
    expect(probe).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(5000);
    expect(probe).toHaveBeenCalledTimes(4);
  });

  it('a switched-off service (?numbering=off) is never retried', async () => {
    const probe = vi.fn(async () => ({ ...initialServiceState(null), checked: true }));
    const seen: ServiceState[] = [];
    watchServices(null, (s) => seen.push(s), [1000], probe).start();
    await flush();
    await vi.advanceTimersByTimeAsync(5000);
    expect(probe).toHaveBeenCalledTimes(1);
    expect(seen.at(-1)?.retrying).toBe(false);
  });
});
