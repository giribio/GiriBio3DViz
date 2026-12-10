/**
 * What is this hand doing? Four poses matter:
 *   pinch  thumb and index fingertips together (a grab): drives rotation, and zoom/roll with two hands
 *   fist   four fingers curled: drives panning
 *   peace  index and middle up, ring and little down, held: resets the view
 *   point  only the index finger up: aims the pointer (a pinch-tap then picks)
 *   open   all four fingers up: "let go", does nothing; held still for a moment it locks or unlocks tracking
 * Distances are in palms (wrist to the base of the middle finger), so a hand near the camera and one far away read the same.
 * Every threshold has two values (enter and leave) so a hand hovering at the edge does not flicker between poses.
 */
import { L, dist, mid, palmCenter, palmSize, type Hand, type Pt } from './landmarks';

export type Pose = 'pinch' | 'fist' | 'open' | 'peace' | 'point' | 'other';

export interface Thresholds {
  /** thumb-index tip distance, in palms: grab below `pinchEnter`, release above `pinchLeave` */
  pinchEnter: number;
  pinchLeave: number;
  /** finger tip distance from the wrist divided by the knuckle's: extended above `extendEnter`, curled below `extendLeave` */
  extendEnter: number;
  extendLeave: number;
}

export const DEFAULT_THRESHOLDS: Thresholds = { pinchEnter: 0.3, pinchLeave: 0.5, extendEnter: 1.55, extendLeave: 1.3 };

export interface HandState {
  pose: Pose;
  pinching: boolean;
  /** extended flags for index, middle, ring, little finger */
  extended: [boolean, boolean, boolean, boolean];
  /** where the hand "is" for tracking: the pinch point while grabbing, otherwise the palm centre */
  anchor: Pt;
  /** index fingertip (the pointer) */
  tip: Pt;
  palm: number;
}

const FINGERS: [number, number][] = [[L.INDEX_TIP, L.INDEX_MCP], [L.MIDDLE_TIP, L.MIDDLE_MCP], [L.RING_TIP, L.RING_MCP], [L.PINKY_TIP, L.PINKY_MCP]];

export function describeHand(h: Hand, aspect: number, prev: HandState | null = null, th: Thresholds = DEFAULT_THRESHOLDS): HandState {
  const palm = palmSize(h, aspect);
  const wrist = h.points[L.WRIST]!;
  const pinchRatio = dist(h.points[L.THUMB_TIP]!, h.points[L.INDEX_TIP]!, aspect) / palm;
  const pinching = prev?.pinching ? pinchRatio < th.pinchLeave : pinchRatio < th.pinchEnter;
  const extended = FINGERS.map(([tip, mcp], i) => {
    const r = dist(h.points[tip]!, wrist, aspect) / Math.max(1e-4, dist(h.points[mcp]!, wrist, aspect));
    return prev?.extended[i] ? r > th.extendLeave : r > th.extendEnter;
  }) as [boolean, boolean, boolean, boolean];
  const [i, m, r, p] = extended;
  const pose: Pose = pinching ? 'pinch'
    : !i && !m && !r && !p ? 'fist'
    : i && m && r && p ? 'open'
    : i && m && !r && !p ? 'peace'
    : i && !m && !r && !p ? 'point'
    : 'other';
  const anchor = pinching ? mid(h.points[L.THUMB_TIP]!, h.points[L.INDEX_TIP]!) : palmCenter(h);
  return { pose, pinching, extended, anchor, tip: h.points[L.INDEX_TIP]!, palm };
}

/** the raw numbers the classifier compares with its thresholds; calibration measures these on the person's own hand */
export interface Metrics {
  /** thumb-index tip distance in palms */
  pinch: number;
  /** tip distance / knuckle distance from the wrist, for index, middle, ring, little */
  ext: [number, number, number, number];
}

export function measure(h: Hand, aspect: number): Metrics {
  const palm = palmSize(h, aspect);
  const wrist = h.points[L.WRIST]!;
  return {
    pinch: dist(h.points[L.THUMB_TIP]!, h.points[L.INDEX_TIP]!, aspect) / palm,
    ext: FINGERS.map(([tip, mcp]) => dist(h.points[tip]!, wrist, aspect) / Math.max(1e-4, dist(h.points[mcp]!, wrist, aspect))) as Metrics['ext'],
  };
}
