// Circuit breaker, pure. docs/flow.md §2.4: N consecutive provider failures open it for
// SS_BREAKER_MS; then ONE probe request is let through (half-open); success closes it, failure
// re-opens it for another full window.
import type { BreakerView } from './types';

export interface BreakerState {
  fails: number;
  openedAt: number | null;
  probeAt: number | null;
}

export const freshBreaker = (): BreakerState => ({ fails: 0, openedAt: null, probeAt: null });

export function breakerView(b: BreakerState, now: number, ms: number): BreakerView {
  if (b.openedAt === null) return 'closed';
  return now - b.openedAt >= ms ? 'half-open' : 'open';
}

// claim=true takes the single half-open probe. A probe claim that never reports back (a dead
// worker) expires after one more window, so the breaker cannot stick open.
export function breakerAllow(b: BreakerState, now: number, ms: number, claim: boolean): boolean {
  const view = breakerView(b, now, ms);
  if (view === 'closed') return true;
  if (view === 'open') return false;
  if (b.probeAt !== null && now - b.probeAt < ms) return false;
  if (claim) b.probeAt = now;
  return true;
}

export function breakerSuccess(b: BreakerState): void {
  b.fails = 0;
  b.openedAt = null;
  b.probeAt = null;
}

export function breakerFailure(b: BreakerState, now: number, threshold: number): void {
  if (b.openedAt !== null) {
    b.openedAt = now; // failed probe (or a late failure while open): restart the window
    b.probeAt = null;
    return;
  }
  b.fails += 1;
  if (b.fails >= threshold) b.openedAt = now;
}
