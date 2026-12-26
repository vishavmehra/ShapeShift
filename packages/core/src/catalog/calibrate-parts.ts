/**
 * The arithmetic of the pointing check (flow.md S-02, technical-doc §5.2), pure so it is tested without a
 * browser. <ss-calibrate> draws it and calls this: where each target sits, whether a tap hit it, and the
 * one record (distance, width, time, hit) that a counted tap leaves behind. Nothing here is stored.
 *
 * The widths are the layout's own sizes (TARGET_SIZES_PX): derive/target.ts reads the miss rate as measured
 * at their mean. Sizes alternate small and large so no stretch of the game is only easy or only hard, and
 * the second half runs the same sizes backwards, so tiredness does not line up with one size. Distances
 * vary because each target sits at a different place across the field.
 */
import { CALIBRATION_TARGETS, CALIBRATION_WARMUP_TARGETS, CALIBRATION_MIN_TRIAL_MS, TARGET_SIZES_PX } from '../config/thresholds';

/** One counted tap: pixels to the target's centre, the target's width, milliseconds, and whether it was hit. Same shape as steward/calibration `TapSample`. */
export interface TapRecord {
  readonly distance: number;
  readonly width: number;
  readonly timeMs: number;
  readonly hit: boolean;
}

export interface Point {
  readonly x: number;
  readonly y: number;
}

/** A round target: `x`, `y` is its centre in the field's own pixels, `width` its diameter. */
export interface Target extends Point {
  readonly width: number;
}

/** Where each target sits across the free width, 0 = far left, 1 = far right. Neighbours differ by at least 0.4, so every move is a real reach. */
const ACROSS = [0.5, 0.1, 0.9, 0.35, 0.85, 0.15, 0.6, 0.05, 0.7, 0.3, 0.95, 0.5, 0.1, 0.9] as const;

/** Small, large, next small, next large ...: 0, n-1, 1, n-2 ... */
function alternate(n: number): number[] {
  return Array.from({ length: n }, (_, i) => (i % 2 === 0 ? i / 2 : n - 1 - (i - 1) / 2));
}

/** The warm-up targets first (not counted), then CALIBRATION_TARGETS counted ones. Deterministic. */
export function planTargets(fieldWidth: number, fieldHeight: number): readonly Target[] {
  const sizes = TARGET_SIZES_PX;
  const order = alternate(sizes.length);
  const total = CALIBRATION_WARMUP_TARGETS + CALIBRATION_TARGETS;
  return Array.from({ length: total }, (_, i) => {
    const counted = i - CALIBRATION_WARMUP_TARGETS;
    const round = counted < 0 ? 0 : Math.floor(counted / sizes.length);
    const slot = counted < 0 ? 0 : counted % sizes.length;
    const pick = order[round % 2 === 0 ? slot : sizes.length - 1 - slot] ?? 0;
    const width = sizes[pick] ?? sizes[0];
    const share = counted < 0 ? 0.5 : (ACROSS[(counted + 1) % ACROSS.length] ?? 0.5);
    const free = Math.max(0, fieldWidth - width);
    return { width, x: width / 2 + share * free, y: fieldHeight / 2 };
  });
}

/** A tap lands on a round target when it is within its radius of the centre. */
export const isHit = (target: Target, tap: Point): boolean => Math.hypot(tap.x - target.x, tap.y - target.y) <= target.width / 2;

export type TapOutcome =
  /** Too soon after the target appeared to be a movement: not counted, the same target stays. */
  | { readonly kind: 'ignored' }
  /** A tap on the practice target: sets the hand's start point and nothing is recorded. */
  | { readonly kind: 'warmup' }
  | { readonly kind: 'counted'; readonly record: TapRecord };

/** One run of the game: feed it taps, it says what each one was. Holds the start point of the next move. */
export class Trials {
  readonly #plan: readonly Target[];
  #index = 0;
  #from: Point | null = null;
  #shownAt = 0;

  constructor(plan: readonly Target[], shownAt: number) {
    this.#plan = plan;
    this.#shownAt = shownAt;
  }

  /** The target on show, or null when the game is over. */
  get target(): Target | null {
    return this.#plan[this.#index] ?? null;
  }
  /** Counted taps so far and how many there will be. */
  get progress(): { readonly done: number; readonly of: number } {
    return { done: Math.max(0, this.#index - CALIBRATION_WARMUP_TARGETS), of: CALIBRATION_TARGETS };
  }
  get finished(): boolean {
    return this.#index >= this.#plan.length;
  }

  tap(point: Point, now: number): TapOutcome {
    const target = this.target;
    if (target === null) return { kind: 'ignored' };
    const timeMs = now - this.#shownAt;
    if (timeMs < CALIBRATION_MIN_TRIAL_MS) return { kind: 'ignored' };
    const from = this.#from;
    const counted = this.#index >= CALIBRATION_WARMUP_TARGETS && from !== null;
    const record: TapRecord = {
      distance: from === null ? 0 : Math.hypot(target.x - from.x, target.y - from.y),
      width: target.width,
      timeMs,
      hit: isHit(target, point),
    };
    this.#from = point;
    this.#index += 1;
    this.#shownAt = now;
    return counted ? { kind: 'counted', record } : { kind: 'warmup' };
  }
}
