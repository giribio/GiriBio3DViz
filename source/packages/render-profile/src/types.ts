export type TierId = 'T0' | 'T1' | 'T2' | 'T3';

export interface Capabilities {
  webgl2: boolean;
  gpuRenderer: string;
  isSoftwareRenderer: boolean;
  maxTextureSize: number;
  maxSamples: number;
  floatRenderTargets: boolean;
  deviceMemoryGB: number | null;
  cores: number;
  devicePixelRatio: number;
  touchPrimary: boolean;
  onBattery: boolean;
}

/** Measured throughput; higher is better. `null` if the benchmark could not run. */
export interface BenchmarkResult {
  /** median ms for the fixed benchmark frame */
  frameMs: number;
}

export interface QualitySettings {
  resolutionScale: number; // 0.25..1 of devicePixelRatio-capped size
  maxDevicePixelRatio: number;
  /** pixels per CSS pixel are never fewer than this (before resolutionScale); omitted = follow the screen */
  minPixelRatio?: number;
  ssao: boolean;
  shadows: boolean;
  outline: boolean;
  antialias: 'none' | 'fxaa' | 'smaa' | 'msaa';
  surfaceDetail: 'low' | 'medium' | 'high';
  maxFps: number;
  /** atom count above which coarse LOD is forced */
  atomBudget: number;
}

export interface RenderProfile {
  tier: TierId;
  quality: QualitySettings;
  capabilities: Capabilities;
  reasons: string[];
}
