/** One Euro filter (Casiez et al. 2012): smooths jitter when a hand is still, but follows quickly when it moves. */
class LowPass {
  private y: number | null = null;
  filter(x: number, alpha: number): number {
    this.y = this.y === null ? x : alpha * x + (1 - alpha) * this.y;
    return this.y;
  }
  last(): number | null { return this.y; }
}

const alphaFor = (cutoff: number, dt: number) => 1 / (1 + 1 / (2 * Math.PI * cutoff * dt));

export class OneEuro {
  private xf = new LowPass();
  private dxf = new LowPass();
  private prev: number | null = null;
  constructor(private minCutoff = 1.5, private beta = 0.04, private dCutoff = 1) {}
  /** `dt` in seconds */
  filter(x: number, dt: number): number {
    const d = this.prev === null ? 0 : (x - this.prev) / Math.max(1e-3, dt);
    this.prev = x;
    const edx = this.dxf.filter(d, alphaFor(this.dCutoff, Math.max(1e-3, dt)));
    const cutoff = this.minCutoff + this.beta * Math.abs(edx);
    return this.xf.filter(x, alphaFor(cutoff, Math.max(1e-3, dt)));
  }
  reset() { this.xf = new LowPass(); this.dxf = new LowPass(); this.prev = null; }
}

/** a 2-D point smoothed on both axes */
export class OneEuro2 {
  private fx: OneEuro;
  private fy: OneEuro;
  constructor(minCutoff?: number, beta?: number) { this.fx = new OneEuro(minCutoff, beta); this.fy = new OneEuro(minCutoff, beta); }
  filter(x: number, y: number, dt: number): [number, number] { return [this.fx.filter(x, dt), this.fy.filter(y, dt)]; }
  reset() { this.fx.reset(); this.fy.reset(); }
}
