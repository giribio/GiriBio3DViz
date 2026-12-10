/**
 * Made-up hands for tests and for driving the app without a camera (the browser test hook feeds these in).
 * Geometry is a simple flat palm: wrist below, knuckles above, fingertips straight up when extended and folded back when
 * curled. The numbers only have to satisfy the same ratios the classifier uses (palm size, tip/knuckle distances).
 */
import type { Frame, Hand, Pt } from './landmarks';

export type SyntheticPose = 'pinch' | 'fist' | 'open' | 'peace' | 'point';

export interface HandSpec {
  pose: SyntheticPose;
  /** palm centre, in image fractions */
  x: number;
  y: number;
  /** palm length in image-height fractions */
  size?: number;
  /** pinch: thumb-to-index tip gap in palms */
  gap?: number;
}

export function syntheticHand(spec: HandSpec): Hand {
  const { x: cx, y: cy, pose } = spec;
  const s = spec.size ?? 0.12;
  const p = (dx: number, dy: number): Pt => ({ x: cx + dx * s, y: cy + dy * s, z: 0 });
  const pts: Pt[] = Array.from({ length: 21 }, () => p(0, 0.6));
  pts[0] = p(0, 0.6);
  // knuckles
  const lat = [-0.3, 0, 0.28, 0.55];
  const mcp = [5, 9, 13, 17], tip = [8, 12, 16, 20];
  const ext: Record<SyntheticPose, boolean[]> = {
    open: [true, true, true, true], fist: [false, false, false, false], peace: [true, true, false, false], point: [true, false, false, false],
    pinch: [false, true, true, true],
  };
  for (let i = 0; i < 4; i++) {
    pts[mcp[i]!] = p(lat[i]!, -0.4);
    pts[mcp[i]! + 1] = p(lat[i]!, -0.4 - (ext[pose][i] ? 0.35 : 0.1));
    pts[mcp[i]! + 2] = p(lat[i]!, -0.4 - (ext[pose][i] ? 0.6 : 0.05));
    pts[tip[i]!] = ext[pose][i] ? p(lat[i]!, -0.4 - 0.9) : p(lat[i]!, 0.15);
  }
  // thumb
  if (pose === 'pinch') {
    const it = pts[8]!;
    // a bent index finger so the thumb can reach it
    pts[8] = p(-0.3, -0.75);
    pts[7] = p(-0.3, -0.6);
    pts[6] = p(-0.3, -0.5);
    pts[4] = { x: pts[8]!.x + (spec.gap ?? 0.1) * s, y: pts[8]!.y, z: it.z };
    pts[3] = p(-0.6, -0.4); pts[2] = p(-0.7, -0.1); pts[1] = p(-0.55, 0.3);
  } else {
    pts[4] = p(-0.95, pose === 'fist' ? 0.0 : -0.1);
    pts[3] = p(-0.8, 0.05); pts[2] = p(-0.65, 0.2); pts[1] = p(-0.45, 0.4);
  }
  return { points: pts, score: 0.99 };
}

export function frameOf(t: number, hands: HandSpec[], aspect = 1): Frame {
  return { t, hands: hands.map(syntheticHand), aspect };
}
