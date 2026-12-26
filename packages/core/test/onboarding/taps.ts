// Synthetic tap records for the pointing check: movement time follows MT = a + b * log2(D / W + 1) exactly
// (plus an optional wobble), over the layout's own target sizes, so a fit recovers a and b.
import type { TapRecord } from '../../src/catalog/calibrate-parts';
import { CALIBRATION_TARGETS, TARGET_SIZES_PX } from '../../src/config/thresholds';

const DISTANCES = [90, 150, 210, 270] as const; // test data only, px

export function taps(a: number, b: number, opts: { wobble?: readonly number[]; misses?: number } = {}): TapRecord[] {
  return Array.from({ length: CALIBRATION_TARGETS }, (_, i) => {
    const distance = DISTANCES[i % DISTANCES.length] ?? 150;
    const width = TARGET_SIZES_PX[(i * 5) % TARGET_SIZES_PX.length] ?? 64;
    const mt = a + b * Math.log2(distance / width + 1);
    return { distance, width, timeMs: mt * (1 + (opts.wobble?.[i] ?? 0)), hit: i >= (opts.misses ?? 0) };
  });
}

/** Times that do not depend on difficulty at all: no fit can honestly come out of these. */
export const noise = (): TapRecord[] =>
  taps(300, 1).map((t, i) => ({ ...t, timeMs: 300 + ((i * 7919) % 400) }));
