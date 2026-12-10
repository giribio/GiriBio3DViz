/**
 * Fit the pose thresholds to one person's hand. The person shows a pinch, a fist and an open hand; the numbers the classifier
 * looks at are measured on each, and the thresholds are placed between what "on" and "off" looked like for that hand.
 * A hand that cannot be told apart (too small in the picture, bad light, a pose not really made) is reported, not guessed at.
 */
import { DEFAULT_THRESHOLDS, type Metrics, type Thresholds } from './classify';

export interface Samples { pinch: Metrics[]; fist: Metrics[]; open: Metrics[] }
export const MIN_SAMPLES = 8;

export type CalibrationResult =
  | { ok: true; thresholds: Thresholds; /** plain-language summary */ notes: string[] }
  | { ok: false; reason: string };

const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); const n = s.length; return n % 2 ? s[(n - 1) / 2]! : (s[n / 2 - 1]! + s[n / 2]!) / 2; };
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function calibrate(s: Samples): CalibrationResult {
  for (const [k, v] of Object.entries(s) as [keyof Samples, Metrics[]][]) {
    if (v.length < MIN_SAMPLES) return { ok: false, reason: `Not enough of your ${k === 'open' ? 'open hand' : k} was seen (${v.length} of ${MIN_SAMPLES} frames). Keep one hand in the picture, in good light.` };
  }
  const pinchClosed = median(s.pinch.map((m) => m.pinch));
  const pinchOpen = median(s.open.map((m) => m.pinch));
  // an open hand must show clearly more than a pinch, in every finger
  const openExt = Math.min(...[0, 1, 2, 3].map((i) => median(s.open.map((m) => m.ext[i]!))));
  const fistExt = Math.max(...[0, 1, 2, 3].map((i) => median(s.fist.map((m) => m.ext[i]!))));
  if (pinchOpen - pinchClosed < 0.25) return { ok: false, reason: 'The pinch and the open hand looked too alike. Touch thumb and index fingertips firmly, and spread the open hand wide.' };
  if (openExt - fistExt < 0.3) return { ok: false, reason: 'The fist and the open hand looked too alike. Curl all four fingers into a fist, then stretch them straight for the open hand.' };
  const pinchEnter = clamp(pinchClosed + 0.3 * (pinchOpen - pinchClosed), 0.12, 0.45);
  const pinchLeave = clamp(pinchClosed + 0.6 * (pinchOpen - pinchClosed), pinchEnter + 0.12, 0.9);
  const extendEnter = fistExt + 0.65 * (openExt - fistExt);
  const extendLeave = fistExt + 0.4 * (openExt - fistExt);
  const thresholds: Thresholds = { pinchEnter, pinchLeave, extendEnter, extendLeave };
  const f = (n: number) => n.toFixed(2);
  return {
    ok: true, thresholds,
    notes: [
      `Pinch grabs below ${f(pinchEnter)} palms and lets go above ${f(pinchLeave)} (defaults ${DEFAULT_THRESHOLDS.pinchEnter} and ${DEFAULT_THRESHOLDS.pinchLeave}).`,
      `A finger counts as straight above ${f(extendEnter)} and as curled below ${f(extendLeave)} (defaults ${DEFAULT_THRESHOLDS.extendEnter} and ${DEFAULT_THRESHOLDS.extendLeave}).`,
    ],
  };
}
