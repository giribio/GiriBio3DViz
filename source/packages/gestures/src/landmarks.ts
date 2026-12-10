/**
 * Hand landmarks (MediaPipe's 21-point model) and the geometry the gesture engine needs. No DOM and no MediaPipe here:
 * the engine takes plain numbers, so it can be tested with made-up hands.
 */
export interface Pt { x: number; y: number; z: number }
export interface Hand { points: Pt[]; handedness?: 'Left' | 'Right'; score?: number }
export interface Frame {
  /** milliseconds, increasing */
  t: number;
  hands: Hand[];
  /** image width / height, so horizontal and vertical distances are comparable */
  aspect: number;
}

/** MediaPipe landmark indices */
export const L = {
  WRIST: 0,
  THUMB_TIP: 4,
  INDEX_MCP: 5, INDEX_TIP: 8,
  MIDDLE_MCP: 9, MIDDLE_TIP: 12,
  RING_MCP: 13, RING_TIP: 16,
  PINKY_MCP: 17, PINKY_TIP: 20,
} as const;

/** distance in image-height units (x is scaled by the aspect ratio so a circle stays a circle) */
export const dist = (a: Pt, b: Pt, aspect: number): number => Math.hypot((a.x - b.x) * aspect, a.y - b.y);

/** palm size: wrist to the base of the middle finger. Everything else is measured in palms, so it works near or far. */
export const palmSize = (h: Hand, aspect: number): number => Math.max(1e-4, dist(h.points[L.WRIST]!, h.points[L.MIDDLE_MCP]!, aspect));

export const mid = (a: Pt, b: Pt): Pt => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 });

export function palmCenter(h: Hand): Pt {
  const ids = [L.WRIST, L.INDEX_MCP, L.MIDDLE_MCP, L.RING_MCP, L.PINKY_MCP];
  const s = ids.reduce((acc, i) => ({ x: acc.x + h.points[i]!.x, y: acc.y + h.points[i]!.y, z: acc.z + h.points[i]!.z }), { x: 0, y: 0, z: 0 });
  return { x: s.x / ids.length, y: s.y / ids.length, z: s.z / ids.length };
}
