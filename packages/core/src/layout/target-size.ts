// Stage 1 of the solver: the tap-target size (technical-doc §5.3). Pure.
//
// Per target stacked at pitch p = W + gap, the cost is
//   J(W) = b * log2(p / W + 1)  +  SCREEN_COST_MS * p / viewport
// the Fitts time to reach the next target (falls as W grows) plus the share of a screen the
// target uses (rises with W). Only `b` varies between visitors, and it multiplies the term that
// falls with W, so the best size can only grow as b grows: J has decreasing differences in
// (W, b) and a one-dimensional argmin of that form is monotone (tested as PR-05).
// Candidates are the floor (from derive: preset size or calibrated size) and every larger size.
import { FITTS_B_DEFAULT_MS, SCREEN_COST_MS, TARGET_SIZES_PX } from '../config/thresholds';

export function chooseTargetPx(
  fittsB: number,
  floorPx: number,
  gapPx: number,
  viewportHeightPx: number,
): number {
  const b = Number.isFinite(fittsB) && fittsB >= 0 ? fittsB : FITTS_B_DEFAULT_MS;
  const gap = Number.isFinite(gapPx) && gapPx >= 0 ? gapPx : 0;
  const sizes = [floorPx, ...TARGET_SIZES_PX.filter((w) => w > floorPx)];
  const cost = (w: number): number =>
    b * Math.log2((w + gap) / w + 1) + (SCREEN_COST_MS * (w + gap)) / viewportHeightPx;
  let best = sizes[0] ?? floorPx;
  for (const w of sizes) if (cost(w) < cost(best)) best = w; // ties keep the smaller size
  return best;
}
