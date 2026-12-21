// Fitts' law fit from calibration taps (technical-doc §5.2). Pure and deterministic.
//   MT = a + b * log2(D / W + 1)       least squares over every sample
//   errorRate = misses / trials
// Degenerate or poor input is rejected, never guessed: the caller falls back to the preset
// default and tells the visitor so. Nothing here reads or stores a profile.
import { CALIBRATION_MIN_R2, CALIBRATION_TARGETS } from '../../config/thresholds';
import type { PointerAbility } from '../../types';

/** One calibration tap: distance and target width in px, movement time in ms, hit or miss. */
export interface TapSample {
  readonly distance: number;
  readonly width: number;
  readonly timeMs: number;
  readonly hit: boolean;
}

export type FitRejection =
  | 'too-few-samples' // fewer than CALIBRATION_TARGETS
  | 'invalid-sample' // NaN, infinite, or not positive
  | 'no-variation' // all targets share one difficulty, or all times are equal
  | 'implausible' // negative slope: slower for easier targets
  | 'poor-fit'; // R^2 below CALIBRATION_MIN_R2

export type FitResult =
  | { readonly ok: true; readonly ability: PointerAbility; readonly r2: number }
  | { readonly ok: false; readonly reason: FitRejection };

const reject = (reason: FitRejection): FitResult => ({ ok: false, reason });
const positive = (x: number): boolean => Number.isFinite(x) && x > 0;

export function fitFitts(samples: readonly TapSample[]): FitResult {
  const n = samples.length;
  if (n < CALIBRATION_TARGETS) return reject('too-few-samples');
  if (!samples.every((s) => positive(s.distance) && positive(s.width) && positive(s.timeMs))) {
    return reject('invalid-sample');
  }
  const x = samples.map((s) => Math.log2(s.distance / s.width + 1));
  const y = samples.map((s) => s.timeMs);
  const mx = x.reduce((p, v) => p + v, 0) / n;
  const my = y.reduce((p, v) => p + v, 0) / n;
  const sxx = x.reduce((p, v) => p + (v - mx) ** 2, 0);
  const syy = y.reduce((p, v) => p + (v - my) ** 2, 0);
  const sxy = x.reduce((p, v, i) => p + (v - mx) * ((y[i] ?? 0) - my), 0);
  // Exact repeats, not `sxx > 0`: rounding in the mean makes identical values look like a spread.
  if (new Set(x).size < 2 || new Set(y).size < 2) return reject('no-variation');
  const b = sxy / sxx;
  if (b < 0) return reject('implausible');
  const r2 = (sxy * sxy) / (sxx * syy);
  if (r2 < CALIBRATION_MIN_R2) return reject('poor-fit');
  const misses = samples.filter((s) => !s.hit).length;
  // A negative intercept is noise around zero, not a faster-than-instant pointer: clamp to 0.
  return { ok: true, r2, ability: { a: Math.max(0, my - b * mx), b, errorRate: misses / n } };
}
