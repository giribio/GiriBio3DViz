/**
 * Camera math for gesture deltas. Pure functions on {position, target, up}: the 3D layer reads a snapshot, calls
 * `applyDeltas`, and writes the result back.
 *
 * Conventions (right-handed, like Mol*): forward = target - position; screen-right = forward x up.
 * The molecule is what appears to move, so each delta moves the CAMERA the opposite way.
 */
import type { Deltas } from './engine';

export type V3 = [number, number, number];
export interface Cam { position: V3; target: V3; up: V3 }

const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);
const unit = (a: V3): V3 => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

/** Rodrigues: rotate v about the unit axis k by `angle` (right-handed) */
export function rotateAbout(v: V3, k: V3, angle: number): V3 {
  const c = Math.cos(angle), s = Math.sin(angle);
  return add(add(mul(v, c), mul(cross(k, v), s)), mul(k, dot(k, v) * (1 - c)));
}

export interface Basis { forward: V3; right: V3; up: V3; distance: number }
export function basis(c: Cam): Basis {
  const d = sub(c.target, c.position);
  const forward = unit(d);
  const right = unit(cross(forward, c.up));
  const up = unit(cross(right, forward)); // re-orthogonalised
  return { forward, right, up, distance: len(d) };
}

export interface ApplyOptions {
  /** vertical field of view in degrees (default 45) */
  fov?: number;
  /** viewport width / height, to turn a fraction of the visible width into world units */
  viewAspect?: number;
  /** the camera never gets closer to the target than this, nor farther than `maxDistance` */
  minDistance?: number;
  maxDistance?: number;
}

export function applyDeltas(cam: Cam, d: Deltas, o: ApplyOptions = {}): Cam {
  const fov = ((o.fov ?? 45) * Math.PI) / 180;
  const aspect = o.viewAspect ?? 1.5;
  let { position, target, up } = cam;
  let b = basis({ position, target, up });

  // rotate the molecule: yaw about the screen's up axis, pitch about its right axis. The camera does the opposite.
  const offset = sub(position, target);
  let off = offset;
  if (d.yaw) { off = rotateAbout(off, b.up, -d.yaw); }
  if (d.pitch) { off = rotateAbout(off, b.right, -d.pitch); up = rotateAbout(b.up, b.right, -d.pitch); }
  else up = b.up;
  position = add(target, off);

  // roll about the view axis (clockwise on screen for + roll)
  if (d.roll) {
    const f = unit(sub(target, position));
    up = rotateAbout(up, f, -d.roll);
  }

  // zoom along the view axis
  if (d.zoom !== 1 && d.zoom > 0) {
    let dist = len(sub(position, target)) / d.zoom;
    dist = Math.min(o.maxDistance ?? Infinity, Math.max(o.minDistance ?? 1e-3, dist));
    position = add(target, mul(unit(sub(position, target)), dist));
  }

  // move the molecule: the camera and its target slide the other way
  if (d.panX || d.panY) {
    b = basis({ position, target, up });
    const visibleH = 2 * b.distance * Math.tan(fov / 2);
    const visibleW = visibleH * aspect;
    const shift = add(mul(b.right, -d.panX * visibleW), mul(b.up, d.panY * visibleH));
    position = add(position, shift);
    target = add(target, shift);
  }
  return { position, target, up: unit(cross(cross(unit(sub(target, position)), up), unit(sub(target, position)))) };
}
