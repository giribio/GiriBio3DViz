import { describe, expect, it } from 'vitest';
import { FrameGovernor, selectProfile, TIER_QUALITY } from './index';
import type { Capabilities } from './types';

const caps = (o: Partial<Capabilities> = {}): Capabilities => ({
  webgl2: true, gpuRenderer: 'NVIDIA RTX', isSoftwareRenderer: false, maxTextureSize: 16384,
  maxSamples: 8, floatRenderTargets: true, deviceMemoryGB: 8, cores: 8, devicePixelRatio: 1,
  touchPrimary: false, onBattery: false, ...o,
});

describe('selectProfile', () => {
  it('no WebGL2 -> T0', () => {
    expect(selectProfile(caps({ webgl2: false }), null).tier).toBe('T0');
  });
  it('software renderer -> T0', () => {
    expect(selectProfile(caps({ isSoftwareRenderer: true, gpuRenderer: 'SwiftShader' }), null).tier).toBe('T0');
  });
  it('fast benchmark -> T3, slow -> T1, very slow -> T0', () => {
    expect(selectProfile(caps(), { frameMs: 2 }).tier).toBe('T3');
    expect(selectProfile(caps(), { frameMs: 8 }).tier).toBe('T2');
    expect(selectProfile(caps(), { frameMs: 30 }).tier).toBe('T1');
    expect(selectProfile(caps(), { frameMs: 100 }).tier).toBe('T0');
  });
  it('device constraints only lower the tier', () => {
    expect(selectProfile(caps({ deviceMemoryGB: 4 }), { frameMs: 1 }).tier).toBe('T1');
    expect(selectProfile(caps({ onBattery: true }), { frameMs: 1 }).tier).toBe('T2');
    expect(selectProfile(caps({ floatRenderTargets: false }), { frameMs: 1 }).tier).toBe('T1');
  });
  it('without benchmark defaults to T2', () => {
    expect(selectProfile(caps(), null).tier).toBe('T2');
  });
  it('override wins and is recorded', () => {
    const p = selectProfile(caps({ webgl2: false }), null, 'T2');
    expect(p.tier).toBe('T2');
    expect(p.reasons.join()).toContain('override');
  });
  it('returns a copy of tier quality', () => {
    const p = selectProfile(caps(), { frameMs: 1 });
    p.quality.ssao = false;
    expect(TIER_QUALITY.T3.ssao).toBe(true);
  });
});

describe('FrameGovernor', () => {
  const feed = (g: FrameGovernor, ms: number, n: number) => {
    let last = null;
    for (let i = 0; i < n; i++) { const r = g.recordFrame(ms); if (r) last = r; }
    return last;
  };

  it('degrades after sustained over-budget windows, in order', () => {
    const g = new FrameGovernor({ ...TIER_QUALITY.T3 });
    expect(feed(g, 30, 60)).toBeNull(); // first window: no change yet
    const q = feed(g, 30, 60);
    expect(q).not.toBeNull();
    expect(q!.resolutionScale).toBe(0.75); // first step
    expect(q!.ssao).toBe(true);
    const q2 = feed(g, 30, 120);
    expect(q2!.ssao).toBe(false);
  });

  it('never degrades below fully-degraded and stops', () => {
    const g = new FrameGovernor({ ...TIER_QUALITY.T3 });
    feed(g, 50, 60 * 40);
    const lvl = g.degradeLevel;
    feed(g, 50, 60 * 10);
    expect(g.degradeLevel).toBe(lvl);
  });

  it('recovers with hysteresis when frames are comfortably fast', () => {
    const g = new FrameGovernor({ ...TIER_QUALITY.T3 });
    feed(g, 30, 60 * 4);
    const degraded = g.degradeLevel;
    expect(degraded).toBeGreaterThan(0);
    feed(g, 5, 60 * 4); // not enough windows yet
    expect(g.degradeLevel).toBe(degraded);
    feed(g, 5, 60 * 10);
    expect(g.degradeLevel).toBeLessThan(degraded);
  });

  it('does nothing in the dead band', () => {
    const g = new FrameGovernor({ ...TIER_QUALITY.T3 });
    expect(feed(g, 14, 60 * 20)).toBeNull(); // between 10 ms and 16.6 ms
    expect(g.degradeLevel).toBe(0);
  });
});
