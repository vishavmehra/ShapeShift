// Hold warning (flow.md S-54, WCAG 2.2.1 Timing Adjustable). Pure: the caller owns the timer.
import { HOLD_WARNING_MS } from '../config/thresholds';

/** Milliseconds from `nowMs` until the warning must show; 0 when it is already due. */
export const msUntilHoldWarning = (expiresAtMs: number, nowMs: number): number =>
  Math.max(0, expiresAtMs - HOLD_WARNING_MS - nowMs);

/** True once the hold has run out. */
export const holdExpired = (expiresAtMs: number, nowMs: number): boolean => nowMs >= expiresAtMs;
