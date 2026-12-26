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

  it('compile and audit limits (D-71): the plan size cap and the audit timeout', () => {
    expect([T.PLAN_MAX_BYTES, T.AUDIT_TIMEOUT_MS]).toEqual([4_096, 4_000]);
    expect([ns.PLAN_MAX_BYTES, ns.AUDIT_TIMEOUT_MS]).toEqual([4_096, 4_000]);
    for (const [k, lo, hi] of [['PLAN_MAX_BYTES', 2_048, 16_384], ['AUDIT_TIMEOUT_MS', 2_000, 10_000]] as const) {
      expect(validateThresholds({ ...T, [k]: lo })).toEqual([]);
      expect(validateThresholds({ ...T, [k]: hi })).toEqual([]);
      expect(validateThresholds({ ...T, [k]: lo - 1 })).toContain(`${k} out of range`);
      expect(validateThresholds({ ...T, [k]: hi + 1 })).toContain(`${k} out of range`);
      expect(validateThresholds({ ...T, [k]: Number.NaN })).toContain(`${k} out of range`);
    }
    // The hard kill must outlast the p95 budget it guards, or every slow screen would be killed.
    expect(T.AUDIT_TIMEOUT_MS).toBeGreaterThan(T.AUDIT_BUDGET_MS);
  });

  it('audit warm-up stop (NEW-12) and page-weight budgets (performance.md 9C, assets.md 9D) sit in their ranges', () => {
    expect([T.AUDIT_WARM_TIMEOUT_MS, T.FIRST_LOAD_KB_NO_PROFILE, T.FIRST_LOAD_KB_WITH_PROFILE]).toEqual([20_000, 250, 300]);
    expect([T.FIRST_LOAD_REQUESTS_NO_PROFILE, T.FIRST_LOAD_REQUESTS_WITH_PROFILE, T.ICONS_MAX_KB, T.FONTS_MAX_KB]).toEqual([20, 22, 8, 0]);
    for (const [k, lo, hi] of [
      ['AUDIT_WARM_TIMEOUT_MS', 10_000, 60_000], ['FIRST_LOAD_KB_NO_PROFILE', 150, 250], ['FIRST_LOAD_KB_WITH_PROFILE', 200, 300],
      ['FIRST_LOAD_REQUESTS_NO_PROFILE', 10, 20], ['FIRST_LOAD_REQUESTS_WITH_PROFILE', 12, 22], ['ICONS_MAX_KB', 4, 8],
    ] as const) {
      expect(validateThresholds({ ...T, [k]: lo })).toEqual([]);
      expect(validateThresholds({ ...T, [k]: hi })).toEqual([]);
      expect(validateThresholds({ ...T, [k]: lo - 1 })).toContain(`${k} out of range`);
      expect(validateThresholds({ ...T, [k]: hi + 1 })).toContain(`${k} out of range`);
    }
    expect(validateThresholds({ ...T, FONTS_MAX_KB: 1 })).toContain('FONTS_MAX_KB out of range');
    // Warm-up is outside the audit stop and must be allowed longer than it, or a slow engine never gets a frame.
    expect(T.AUDIT_WARM_TIMEOUT_MS).toBeGreaterThan(T.AUDIT_TIMEOUT_MS);
  });

  it('text limits (D-93): the longest model-written sentence and the longest peer name', () => {
    expect([T.MODEL_TEXT_MAX_CHARS, T.PEER_NAME_MAX_CHARS]).toEqual([300, 64]);
    expect([ns.MODEL_TEXT_MAX_CHARS, ns.PEER_NAME_MAX_CHARS]).toEqual([300, 64]);
    for (const [k, lo, hi] of [['MODEL_TEXT_MAX_CHARS', 150, 600], ['PEER_NAME_MAX_CHARS', 32, 120]] as const) {
      expect(validateThresholds({ ...T, [k]: lo })).toEqual([]);
      expect(validateThresholds({ ...T, [k]: hi })).toEqual([]);
      expect(validateThresholds({ ...T, [k]: lo - 1 })).toContain(`${k} out of range`);
      expect(validateThresholds({ ...T, [k]: hi + 1 })).toContain(`${k} out of range`);
      expect(validateThresholds({ ...T, [k]: Number.NaN })).toContain(`${k} out of range`);
    }
  });

  it('date window (proposed): the default span of a date field with no declared window', () => {
    expect([T.DATE_DEFAULT_WINDOW_DAYS, ns.DATE_DEFAULT_WINDOW_DAYS]).toEqual([365, 365]);
    expect(validateThresholds({ ...T, DATE_DEFAULT_WINDOW_DAYS: 30 })).toEqual([]);
    expect(validateThresholds({ ...T, DATE_DEFAULT_WINDOW_DAYS: 730 })).toEqual([]);
    for (const bad of [29, 731, Number.NaN]) expect(validateThresholds({ ...T, DATE_DEFAULT_WINDOW_DAYS: bad })).toContain('DATE_DEFAULT_WINDOW_DAYS out of range');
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
