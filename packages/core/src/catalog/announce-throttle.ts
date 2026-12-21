/**
 * Latest-wins throttle for live-region text (docs/config-and-thresholds.md §10B,
 * ANNOUNCE_MIN_GAP_MS): screen readers drop rapid updates, so at most one update is
 * applied per `minGapMs`; updates arriving sooner collapse into the newest one.
 *
 * Pure apart from the timer and clock, both injectable for tests.
 */
export interface LatestThrottle {
  /** Apply `value` now if the gap has passed, otherwise keep only the newest and apply it later. */
  push(value: string): void;
  /** Drop any pending value without applying it. */
  cancel(): void;
}

export function createLatestThrottle(
  minGapMs: number,
  apply: (value: string) => void,
  now: () => number = () => performance.now(),
): LatestThrottle {
  let lastAppliedAt = Number.NEGATIVE_INFINITY;
  let pending: string | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const flush = (): void => {
    timer = null;
    if (pending === null) return;
    const wait = lastAppliedAt + minGapMs - now();
    if (wait > 0) {
      // Timers can fire a hair early; re-arm for the remainder instead of breaking the gap.
      timer = setTimeout(flush, wait);
      return;
    }
    const value = pending;
    pending = null;
    lastAppliedAt = now();
    apply(value);
  };

  return {
    push(value: string): void {
      pending = value;
      if (timer === null) flush();
    },
    cancel(): void {
      pending = null;
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    },
  };
}
