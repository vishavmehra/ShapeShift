// binAbility: coarse, monotone, idempotent ability for the solver and the plan cache key.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { FITTS_A_DEFAULT_MS, FITTS_B_DEFAULT_MS } from '../../src/config/thresholds';
import { binAbility } from '../../src/layout/ability-bins';

const ms = fc.double({ min: 0, max: 2000, noNaN: true });
const bins = (a: number, b: number) => binAbility({ fittsA: a, fittsB: b });

describe('binAbility', () => {
  it('the preset defaults are bin 1 and cost as themselves', () => {
    expect(bins(FITTS_A_DEFAULT_MS, FITTS_B_DEFAULT_MS)).toEqual({ aBin: 1, bBin: 1, a: FITTS_A_DEFAULT_MS, b: FITTS_B_DEFAULT_MS });
  });

  it('is monotone: a larger value never gets a lower bin (keeps PR-05)', () => {
    fc.assert(
      fc.property(ms, ms, (x, y) => {
        const [lo, hi] = x <= y ? [x, y] : [y, x];
        expect(bins(hi, hi).bBin).toBeGreaterThanOrEqual(bins(lo, lo).bBin);
        expect(bins(hi, hi).aBin).toBeGreaterThanOrEqual(bins(lo, lo).aBin);
      }),
      { numRuns: 1000 },
    );
  });

  it('is idempotent: binning the binned values changes nothing', () => {
    fc.assert(
      fc.property(ms, ms, (a, b) => {
        const once = bins(a, b);
        expect(bins(once.a, once.b)).toEqual(once);
      }),
    );
  });

  it('is coarse: far fewer bins than values, and the binned value is within half a default', () => {
    fc.assert(
      fc.property(ms, ms, (a, b) => {
        const r = bins(a, b);
        expect(Math.abs(r.b - b)).toBeLessThanOrEqual(FITTS_B_DEFAULT_MS / 2 + 1e-9);
        expect(Math.abs(r.a - a)).toBeLessThanOrEqual(FITTS_A_DEFAULT_MS / 2 + 1e-9);
      }),
    );
    const distinct = new Set(Array.from({ length: 2001 }, (_, i) => bins(0, i).bBin));
    expect(distinct.size).toBeLessThan(20);
  });

  it.each([Number.NaN, -1, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])('a damaged value (%s) takes the default bin', (bad) => {
    expect(bins(bad, bad)).toMatchObject({ aBin: 1, bBin: 1 });
  });
});
