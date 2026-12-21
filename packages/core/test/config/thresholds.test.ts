import { describe, expect, it } from 'vitest';
import * as ns from '../../src/config/thresholds';
import { T, assertThresholds, validateThresholds } from '../../src/config/thresholds';

describe('thresholds (config-and-thresholds.md)', () => {
  it('ships a valid config', () => {
    expect(validateThresholds()).toEqual([]);
    expect(() => assertThresholds()).not.toThrow();
  });

  it('quick-reference card values (config §11B)', () => {
    expect([T.DWELL_MS, T.MAGNET_RADIUS_PX, T.VOICE_ACCEPT, T.VOICE_MARGIN]).toEqual([800, 48, 0.72, 0.1]);
    expect([T.PARTNER_ABANDON_MS, T.RECONCILE_FIRST_MS, T.RECONCILE_SECOND_MS]).toEqual([20_000, 3_000, 15_000]);
    expect(T.HOLD_WARNING_MS).toBe(120_000);
    expect(T.ANNOUNCE_MIN_GAP_MS).toBe(250);
    expect(T.TARGET_SIZES_PX).toEqual([48, 56, 64, 72, 80, 96]);
  });

  it('T and the named exports agree', () => {
    for (const [k, v] of Object.entries(T)) expect(ns[k as keyof typeof ns]).toEqual(v);
  });

  it('flags a typo like DWELL_MS: 80 (config §10J)', () => {
    expect(validateThresholds({ ...T, DWELL_MS: 80 })).toContain('DWELL_MS out of range');
  });

  it.each([
    ['VOICE_ACCEPT', 0.5], ['VOICE_ACCEPT', 0.9], ['MIN_TARGET_PX', 24], ['MIN_TARGET_PX', 43],
    ['HOLD_WARNING_MS', 19_000], ['PARTNER_ABANDON_MS', 41_000], ['RECONCILE_SECOND_MS', 31_000],
    ['AUDIT_BUDGET_MS', 251], ['CHUNK_LIMIT_ONE', 2], ['MAX_LIVE_REGIONS_PER_SCREEN', 3],
    ['CARDS_MAX', Number.NaN], ['TEXT_SCALE_MIN', 0.5], ['TEXT_SCALE_MIN', 1.5], ['TEXT_SCALE_MAX', 3], ['TEXT_SCALE_MAX', 5],
  ] as const)('rejects %s = %s', (k, v) => {
    expect(validateThresholds({ ...T, [k]: v })).toContain(`${k} out of range`);
  });

  it('text scale bounds are 1 and 4 (api-contracts §10A), and the consent length limit is gone (D-49)', () => {
    expect([T.TEXT_SCALE_MIN, T.TEXT_SCALE_MAX]).toEqual([1, 4]);
    expect(ns.TEXT_SCALE_MIN).toBe(1);
    expect(ns.TEXT_SCALE_MAX).toBe(4);
    expect('CONSENT_VISIBLE_CHARS' in T).toBe(false);
    expect('CONSENT_VISIBLE_CHARS' in ns).toBe(false);
    expect(validateThresholds({ ...T, TEXT_SCALE_MAX: 1 })).toContain('TEXT_SCALE_MAX out of range');
  });

  it('rejects broken interactions and unsorted target sizes', () => {
    expect(validateThresholds({ ...T, HOLD_DURATION_MS: 300_000 })).toContain('HOLD_WARNING_MS must not exceed HOLD_DURATION_MS');
    expect(validateThresholds({ ...T, TARGET_SIZES_PX: [64, 48] })).not.toEqual([]);
    expect(validateThresholds({ ...T, TARGET_SIZES_PX: [40, 48] })).not.toEqual([]);
    expect(() => assertThresholds({ ...T, DWELL_MS: 80 })).toThrow(/DWELL_MS/);
  });

  it('accepts the edges of every range', () => {
    expect(validateThresholds({ ...T, DWELL_MS: 500 })).toEqual([]);
    expect(validateThresholds({ ...T, DWELL_MS: 1_200 })).toEqual([]);
  });
});
