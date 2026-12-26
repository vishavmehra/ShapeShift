// One Euro filter (Casiez, Roussel, Vogel 2012) for the projected nose-tip position (technical-doc §5.8).
// Each step is `out = a * x + (1 - a) * prev` with a in (0, 1), a convex mix, so the output never leaves
// the range of the inputs seen so far: no overshoot on a step, nothing unbounded (PR-H1). Pure; time is
// the caller's, in milliseconds, so a test can drive it with no clock.
import { ONE_EURO_BETA, ONE_EURO_D_CUTOFF_HZ, ONE_EURO_MIN_CUTOFF_HZ } from './config';
import type { Point } from './types';

export interface OneEuroParams {
  /** Hz. Lower means steadier at rest. */
  readonly minCutoff: number;
  /** Lower cut-off rise per unit speed. Higher means less lag in a fast move. */
  readonly beta: number;
  /** Hz. Smoothing of the speed estimate. */
  readonly dCutoff: number;
}

export const DEFAULT_ONE_EURO: OneEuroParams = {
  minCutoff: ONE_EURO_MIN_CUTOFF_HZ,
  beta: ONE_EURO_BETA,
  dCutoff: ONE_EURO_D_CUTOFF_HZ,
};

const smoothing = (cutoffHz: number, dtS: number): number => 1 / (1 + 1 / (2 * Math.PI * cutoffHz) / dtS);

export interface OneEuro {
  /** The filtered value for `x` at time `tMs`. A non-finite input, or a time that did not advance, repeats the last output. */
  next(x: number, tMs: number): number;
  reset(): void;
}

export function createOneEuro(p: OneEuroParams = DEFAULT_ONE_EURO): OneEuro {
  let prev: number | undefined;
  let prevRaw = 0;
  let prevT = 0;
  let speed = 0;
  return {
    next(x, tMs) {
      if (!Number.isFinite(x) || !Number.isFinite(tMs)) return prev ?? 0;
      if (prev === undefined) {
        prev = x;
        prevRaw = x;
        prevT = tMs;
        return x;
      }
      const dt = (tMs - prevT) / 1000;
      if (!(dt > 0)) return prev;
      const aD = smoothing(p.dCutoff, dt);
      speed = aD * ((x - prevRaw) / dt) + (1 - aD) * speed;
      const a = smoothing(p.minCutoff + p.beta * Math.abs(speed), dt);
      // The mix is convex, so it is between the two; the clamp only removes the last bit of rounding.
      const out = Math.min(Math.max(x, prev), Math.max(Math.min(x, prev), a * x + (1 - a) * prev));
      prevRaw = x;
      prevT = tMs;
      if (Number.isFinite(out)) prev = out;
      return prev;
    },
    reset() {
      prev = undefined;
      speed = 0;
    },
  };
}

export interface PointFilter {
  next(p: Point, tMs: number): Point;
  reset(): void;
}

/** One filter per axis, on the same clock. */
export function createPointFilter(p: OneEuroParams = DEFAULT_ONE_EURO): PointFilter {
  const fx = createOneEuro(p);
  const fy = createOneEuro(p);
  return {
    next: (pt, t) => ({ x: fx.next(pt.x, t), y: fy.next(pt.y, t) }),
    reset() {
      fx.reset();
      fy.reset();
    },
  };
}
