import type { BenchmarkResult, Capabilities, QualitySettings, RenderProfile, TierId } from './types';

export const TIER_QUALITY: Record<TierId, QualitySettings> = {
  T0: {
    resolutionScale: 0.5, maxDevicePixelRatio: 1, ssao: false, shadows: false, outline: false,
    antialias: 'none', surfaceDetail: 'low', maxFps: 20, atomBudget: 20_000,
  },
  T1: {
    resolutionScale: 0.75, maxDevicePixelRatio: 1.5, ssao: false, shadows: false, outline: false,
    antialias: 'fxaa', surfaceDetail: 'low', maxFps: 30, atomBudget: 150_000,
  },
  T2: {
    resolutionScale: 1, maxDevicePixelRatio: 2, ssao: true, shadows: false, outline: true,
    antialias: 'smaa', surfaceDetail: 'medium', maxFps: 60, atomBudget: 800_000,
  },
  T3: {
    resolutionScale: 1, maxDevicePixelRatio: 3, ssao: true, shadows: true, outline: true,
    antialias: 'msaa', surfaceDetail: 'high', maxFps: 120, atomBudget: 5_000_000,
  },
};

/** Benchmark frame-time thresholds (ms) for the fixed micro-benchmark scene. */
export const BENCH_T3_MS = 4;
export const BENCH_T2_MS = 10;
export const BENCH_T1_MS = 40;

/**
 * Pure function: capabilities (+ optional benchmark) -> tier. No DOM access,
 * so it is unit-testable and re-usable by the server-side fallback.
 */
export function selectProfile(
  caps: Capabilities,
  bench: BenchmarkResult | null,
  override?: TierId,
): RenderProfile {
  const reasons: string[] = [];
  let tier: TierId;

  if (!caps.webgl2) {
    tier = 'T0';
    reasons.push('WebGL2 unavailable');
  } else if (caps.isSoftwareRenderer) {
    tier = 'T0';
    reasons.push(`software renderer (${caps.gpuRenderer})`);
  } else {
    // Start from benchmark if present; otherwise from heuristics.
    if (bench) {
      tier = bench.frameMs <= BENCH_T3_MS ? 'T3'
        : bench.frameMs <= BENCH_T2_MS ? 'T2'
        : bench.frameMs <= BENCH_T1_MS ? 'T1' : 'T0';
      reasons.push(`benchmark ${bench.frameMs.toFixed(1)} ms/frame`);
    } else {
      tier = 'T2';
      reasons.push('no benchmark; default T2');
    }

    // Hard caps from device constraints (never raise a tier, only lower).
    const cap = (max: TierId, why: string) => {
      if (rank(tier) > rank(max)) { tier = max; reasons.push(why); }
    };
    if (caps.maxTextureSize < 4096) cap('T1', 'small max texture size');
    if (!caps.floatRenderTargets) cap('T1', 'no float render targets');
    if (caps.deviceMemoryGB !== null && caps.deviceMemoryGB <= 4) cap('T1', 'low device memory');
    if (caps.touchPrimary && caps.deviceMemoryGB !== null && caps.deviceMemoryGB <= 6) cap('T1', 'touch device, limited memory');
    if (caps.onBattery) cap('T2', 'on battery');
  }

  if (override) {
    reasons.push(`user override ${override}`);
    tier = override;
  }

  return { tier, quality: { ...TIER_QUALITY[tier] }, capabilities: caps, reasons };
}

export function rank(t: TierId): number {
  return { T0: 0, T1: 1, T2: 2, T3: 3 }[t];
}
