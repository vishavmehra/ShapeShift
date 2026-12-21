// Tap-target size from a measured miss rate (technical-doc §5.2, config §4). Pure.
//
// Model: pointing endpoints scatter logistically around the target centre with scale s, so a
// target of width W is missed with probability  e(W) = 2 / (1 + exp(W / 2s)).
// The profile stores one miss rate `e0`. The calibration game draws its targets from
// TARGET_SIZES_PX, so `e0` was measured at their mean width W0 (CALIBRATION_REF_WIDTH_PX).
// Solving e(W0) = e0 for s and e(W) = TARGET_ERROR_RATE for W gives
//   W = W0 * ln(2/T - 1) / ln(2/e0 - 1)
// which grows with e0. No free parameter: nothing here is tuned beyond thresholds.ts.
import { TARGET_ERROR_RATE, TARGET_SIZES_PX } from '../config/thresholds';

const SIZES = TARGET_SIZES_PX;
const SMALLEST = SIZES[0];
const LARGEST = SIZES[SIZES.length - 1] ?? SMALLEST;

/** Mean width of the calibration targets: the width at which a stored miss rate was measured. */
export const CALIBRATION_REF_WIDTH_PX = SIZES.reduce<number>((s, w) => s + w, 0) / SIZES.length;

/** Width (px, continuous) at which a pointer with miss rate `e0` just meets TARGET_ERROR_RATE. */
export function requiredWidthPx(e0: number): number {
  if (Number.isNaN(e0) || e0 >= 1) return Number.POSITIVE_INFINITY; // unknown or always missing: largest
  if (e0 <= 0) return 0; // never misses at the reference width: no size needed
  const odds = (e: number): number => Math.log(2 / e - 1);
  return (CALIBRATION_REF_WIDTH_PX * odds(TARGET_ERROR_RATE)) / odds(e0);
}

/** Smallest allowed size at or above the required width, capped at the largest size. */
export function targetPxForError(e0: number): number {
  const need = requiredWidthPx(e0);
  return SIZES.find((w) => w >= need) ?? LARGEST;
}
