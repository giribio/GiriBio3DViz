import { detectBattery, detectCapabilities, runBenchmark } from './detect';
import { selectProfile } from './tiers';
import type { RenderProfile, TierId } from './types';

export * from './types';
export * from './tiers';
export * from './governor';
export * from './level';
export { detectCapabilities, runBenchmark } from './detect';

const CACHE_KEY = 'vizu.renderProfile.v1';

/** Detect hardware, benchmark (cached per GPU), and pick a tier. */
export async function detectRenderProfile(override?: TierId): Promise<RenderProfile> {
  const caps = detectCapabilities();
  caps.onBattery = await detectBattery();

  let bench = null;
  if (caps.webgl2 && !caps.isSoftwareRenderer) {
    try {
      const cached = JSON.parse(localStorage.getItem(CACHE_KEY) ?? 'null');
      if (cached?.gpu === caps.gpuRenderer) bench = { frameMs: cached.frameMs as number };
    } catch { /* storage unavailable */ }
    if (!bench) {
      bench = runBenchmark();
      if (bench) {
        try { localStorage.setItem(CACHE_KEY, JSON.stringify({ gpu: caps.gpuRenderer, frameMs: bench.frameMs })); } catch { /* ignore */ }
      }
    }
  }
  return selectProfile(caps, bench, override);
}
