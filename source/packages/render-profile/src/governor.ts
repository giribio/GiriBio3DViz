import type { QualitySettings } from './types';

/** Degradation steps, applied in order; recovery applies them in reverse. */
type Step = (q: QualitySettings) => boolean; // returns true if it changed something

const DEGRADE: Step[] = [
  (q) => (q.resolutionScale > 0.75 ? ((q.resolutionScale = 0.75), true) : false),
  (q) => (q.ssao ? ((q.ssao = false), true) : false),
  (q) => (q.shadows ? ((q.shadows = false), true) : false),
  (q) => (q.outline ? ((q.outline = false), true) : false),
  (q) => (q.antialias === 'msaa' || q.antialias === 'smaa' ? ((q.antialias = 'fxaa'), true) : false),
  (q) => (q.surfaceDetail !== 'low' ? ((q.surfaceDetail = 'low'), true) : false),
  (q) => (q.resolutionScale > 0.5 ? ((q.resolutionScale = 0.5), true) : false),
];

export interface GovernorOptions {
  /** target frame time in ms (default 16.6) */
  budgetMs?: number;
  windowSize?: number;
  /** consecutive over-budget windows before degrading */
  degradeAfter?: number;
  /** consecutive comfortably-under-budget windows before recovering */
  recoverAfter?: number;
  /** recover only when p95 < budget * recoverHeadroom */
  recoverHeadroom?: number;
}

/**
 * Frame-time governor. Feed `recordFrame(ms)` each rendered frame; it returns
 * new settings when a change is warranted, else null. Hysteresis (separate
 * degrade/recover counters and headroom) prevents flicker.
 */
export class FrameGovernor {
  private samples: number[] = [];
  private over = 0;
  private under = 0;
  private level = 0; // number of degrade steps currently applied
  private readonly o: Required<GovernorOptions>;

  constructor(private readonly target: QualitySettings, opts: GovernorOptions = {}) {
    this.o = {
      budgetMs: opts.budgetMs ?? 1000 / 60,
      windowSize: opts.windowSize ?? 60,
      degradeAfter: opts.degradeAfter ?? 2,
      recoverAfter: opts.recoverAfter ?? 5,
      recoverHeadroom: opts.recoverHeadroom ?? 0.6,
    };
  }

  get degradeLevel() { return this.level; }

  recordFrame(ms: number): QualitySettings | null {
    this.samples.push(ms);
    if (this.samples.length < this.o.windowSize) return null;
    const p95 = percentile(this.samples, 0.95);
    this.samples = [];

    if (p95 > this.o.budgetMs) {
      this.over++; this.under = 0;
      if (this.over >= this.o.degradeAfter) { this.over = 0; return this.step(+1); }
    } else if (p95 < this.o.budgetMs * this.o.recoverHeadroom) {
      this.under++; this.over = 0;
      if (this.under >= this.o.recoverAfter) { this.under = 0; return this.step(-1); }
    } else {
      this.over = 0; this.under = 0;
    }
    return null;
  }

  /** Settings at a given degrade level, computed from the tier target. */
  private settingsAt(level: number): QualitySettings {
    const q = { ...this.target };
    let applied = 0;
    for (const s of DEGRADE) {
      if (applied >= level) break;
      if (s(q)) applied++;
    }
    return q;
  }

  private step(dir: 1 | -1): QualitySettings | null {
    const max = this.maxLevel();
    const next = Math.min(max, Math.max(0, this.level + dir));
    if (next === this.level) return null;
    this.level = next;
    return this.settingsAt(next);
  }

  private maxLevel(): number {
    const q = { ...this.target };
    return DEGRADE.reduce((n, s) => n + (s(q) ? 1 : 0), 0);
  }
}

export function percentile(xs: number[], p: number): number {
  const s = [...xs].sort((a, b) => a - b);
  const i = Math.min(s.length - 1, Math.floor(p * s.length));
  return s[i] ?? 0;
}
