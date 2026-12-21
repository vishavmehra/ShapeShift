import { describe, expect, it } from 'vitest';
import { HOLD_DURATION_MS, HOLD_WARNING_MS } from '../../src/config/thresholds';
import { holdExpired, msUntilHoldWarning } from '../../src/flow/hold-timer';

describe('hold warning (S-54)', () => {
  const now = 1_000_000;
  const expiresAt = now + HOLD_DURATION_MS;
  it('fires HOLD_WARNING_MS before expiry, and at once when already due', () => {
    expect(msUntilHoldWarning(expiresAt, now)).toBe(expiresAt - HOLD_WARNING_MS - now);
    expect(msUntilHoldWarning(expiresAt, expiresAt - HOLD_WARNING_MS)).toBe(0);
    expect(msUntilHoldWarning(expiresAt, expiresAt + 5)).toBe(0);
  });
  it('knows when the hold has ended', () => {
    expect(holdExpired(expiresAt, expiresAt - 1)).toBe(false);
    expect(holdExpired(expiresAt, expiresAt)).toBe(true);
  });
});
