// technical-doc §5.2 guarding test: synthetic data with known a and b recovers them within 10%;
// degenerate input is rejected, never guessed.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CALIBRATION_MIN_R2, CALIBRATION_TARGETS, TARGET_SIZES_PX } from '../../src/config/thresholds';
import { fitFitts, type TapSample } from '../../src/steward/calibration/fit';

const DISTANCES = [120, 200, 280, 360] as const; // test data only, px

/** CALIBRATION_TARGETS taps over varied D and W (widths from the allowed sizes). */
function synth(a: number, b: number, noise: readonly number[] = [], misses = 0): TapSample[] {
  return Array.from({ length: CALIBRATION_TARGETS }, (_, i) => {
    const distance = DISTANCES[i % DISTANCES.length] ?? 200;
    const width = TARGET_SIZES_PX[(i * 5) % TARGET_SIZES_PX.length] ?? 64;
    const mt = a + b * Math.log2(distance / width + 1);
    return { distance, width, timeMs: mt * (1 + (noise[i] ?? 0)), hit: i >= misses };
  });
}

const within = (got: number, want: number, tol = 0.1): boolean => Math.abs(got - want) <= tol * want;

describe('fitFitts', () => {
  it('recovers known a and b exactly from clean data', () => {
    const r = fitFitts(synth(180, 220));
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.ability.a).toBeCloseTo(180, 6);
      expect(r.ability.b).toBeCloseTo(220, 6);
      expect(r.r2).toBeCloseTo(1, 9);
    }
  });

  it('recovers a and b within 10% from clean data over the whole schema range', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 1, max: 2000, noNaN: true }),
        fc.double({ min: 1, max: 2000, noNaN: true }),
        (a, b) => {
          const r = fitFitts(synth(a, b));
          expect(r.ok).toBe(true);
          if (r.ok) {
            expect(within(r.ability.a, a)).toBe(true);
            expect(within(r.ability.b, b)).toBe(true);
          }
        },
      ),
      { numRuns: 300 },
    );
  });

  it('recovers a and b within 10% from data with 0.2% timing noise', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 150, max: 600, noNaN: true }),
        fc.double({ min: 150, max: 600, noNaN: true }),
        fc.array(fc.double({ min: -0.002, max: 0.002, noNaN: true }), { minLength: 12, maxLength: 12 }),
        (a, b, noise) => {
          const r = fitFitts(synth(a, b, noise));
          expect(r.ok).toBe(true);
          if (r.ok) {
            expect(within(r.ability.a, a)).toBe(true);
            expect(within(r.ability.b, b)).toBe(true);
          }
        },
      ),
      { numRuns: 300 },
    );
  });

  it('error rate is misses over trials', () => {
    const r = fitFitts(synth(180, 220, [], 3));
    expect(r.ok && r.ability.errorRate).toBe(3 / CALIBRATION_TARGETS);
  });

  it('is deterministic and does not mutate the samples', () => {
    const s = synth(200, 150, [0.01, -0.01, 0.005]);
    const frozen = JSON.stringify(s);
    expect(fitFitts(s)).toEqual(fitFitts(structuredClone(s)));
    expect(JSON.stringify(s)).toBe(frozen);
  });

  it('rejects too few samples', () => {
    expect(fitFitts(synth(200, 150).slice(0, CALIBRATION_TARGETS - 1))).toEqual({ ok: false, reason: 'too-few-samples' });
    expect(fitFitts([])).toEqual({ ok: false, reason: 'too-few-samples' });
  });

  it.each([
    ['NaN time', { timeMs: Number.NaN }],
    ['zero width', { width: 0 }],
    ['negative distance', { distance: -10 }],
    ['infinite time', { timeMs: Number.POSITIVE_INFINITY }],
  ])('rejects an invalid sample (%s)', (_name, patch) => {
    const s = synth(200, 150);
    s[4] = { ...(s[4] as TapSample), ...patch };
    expect(fitFitts(s)).toEqual({ ok: false, reason: 'invalid-sample' });
  });

  it('rejects data with one difficulty (nothing to fit a slope to)', () => {
    const same = Array.from({ length: CALIBRATION_TARGETS }, (_, i) => ({ distance: 200, width: 64, timeMs: 300 + i, hit: true }));
    expect(fitFitts(same)).toEqual({ ok: false, reason: 'no-variation' });
  });

  it('rejects data where every time is equal', () => {
    const flat = synth(0, 0).map((s) => ({ ...s, timeMs: 400 }));
    expect(fitFitts(flat)).toEqual({ ok: false, reason: 'no-variation' });
  });

  it('rejects a negative slope (slower on easier targets)', () => {
    expect(fitFitts(synth(900, -100))).toEqual({ ok: false, reason: 'implausible' });
  });

  it('rejects noise: R^2 below CALIBRATION_MIN_R2 means fall back to the preset', () => {
    const noisy = synth(200, 20).map((s, i) => ({ ...s, timeMs: 200 + ((i * 7919) % 13) * 40 }));
    const r = fitFitts(noisy);
    expect(r).toEqual({ ok: false, reason: 'poor-fit' });
    expect(CALIBRATION_MIN_R2).toBeGreaterThan(0);
  });

  it('never returns a negative intercept', () => {
    const r = fitFitts(synth(-30, 200, [], 0).map((s) => ({ ...s, timeMs: Math.max(1, s.timeMs) })));
    if (r.ok) expect(r.ability.a).toBeGreaterThanOrEqual(0);
  });

  it('never throws on arbitrary numeric samples', () => {
    const sample = fc.record({ distance: fc.double(), width: fc.double(), timeMs: fc.double(), hit: fc.boolean() });
    fc.assert(
      fc.property(fc.array(sample, { maxLength: 30 }), (xs) => {
        const r = fitFitts(xs);
        if (r.ok) {
          expect(Number.isFinite(r.ability.a) && r.ability.a >= 0).toBe(true);
          expect(Number.isFinite(r.ability.b) && r.ability.b >= 0).toBe(true);
          expect(r.ability.errorRate >= 0 && r.ability.errorRate <= 1).toBe(true);
        }
      }),
    );
  });
});
