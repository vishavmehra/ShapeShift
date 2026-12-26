// One Euro filter. PR-H1: the output stays inside the range of the inputs (bounded, no overshoot on a
// step). The property runs against the real filter and, to show it is not vacuous, fails against a filter
// that extrapolates.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createOneEuro, createPointFilter, DEFAULT_ONE_EURO, type OneEuro } from '../../../src/input/head/filter';

const steps = fc.array(fc.record({ x: fc.double({ min: -5_000, max: 5_000, noNaN: true }), dt: fc.integer({ min: 1, max: 200 }) }), { minLength: 1, maxLength: 80 });

/** True when every output stays between the smallest and largest input seen so far. */
function bounded(make: () => OneEuro, seq: ReadonlyArray<{ x: number; dt: number }>): boolean {
  const f = make();
  let t = 0;
  let lo = Infinity;
  let hi = -Infinity;
  for (const s of seq) {
    t += s.dt;
    lo = Math.min(lo, s.x);
    hi = Math.max(hi, s.x);
    const out = f.next(s.x, t);
    if (!(out >= lo && out <= hi)) return false;
  }
  return true;
}

/** A filter that predicts ahead: it overshoots a step. */
const extrapolating = (): OneEuro => {
  let prev: number | undefined;
  return {
    next(x) {
      const out = prev === undefined ? x : x + (x - prev) * 0.5;
      prev = x;
      return out;
    },
    reset() {
      prev = undefined;
    },
  };
};

describe('One Euro filter', () => {
  it('uses the documented parameters (technical-doc §5.8)', () => {
    expect(DEFAULT_ONE_EURO).toEqual({ minCutoff: 1.0, beta: 0.007, dCutoff: 1.0 });
  });

  it('PR-H1 positive: output stays inside the range of the inputs', () => {
    fc.assert(fc.property(steps, (seq) => bounded(() => createOneEuro(), seq)), { numRuns: 300 });
  });

  it('PR-H1 negative: the check fails for a filter that overshoots', () => {
    expect(() => fc.assert(fc.property(steps, (seq) => bounded(extrapolating, seq)), { numRuns: 300 })).toThrow();
  });

  it('a step from 0 to 100 rises monotonically and never passes 100', () => {
    const f = createOneEuro();
    f.next(0, 0);
    let prev = 0;
    for (let i = 1; i <= 120; i++) {
      const out = f.next(100, i * 33);
      expect(out).toBeGreaterThanOrEqual(prev);
      expect(out).toBeLessThanOrEqual(100);
      prev = out;
    }
    expect(prev).toBeGreaterThan(90); // and it gets there
  });

  it('smooths jitter at rest more than it smooths a fast move', () => {
    const rest = createOneEuro();
    rest.next(500, 0);
    const jitter = rest.next(510, 33); // a 10 px wobble at rest
    expect(jitter - 500).toBeLessThan(5);
    const fast = createOneEuro();
    fast.next(0, 0);
    const lag = (x: number): number => {
      let out = 0;
      for (let i = 1; i <= 10; i++) out = fast.next(x * i, i * 33); // 300 px per second
      return x * 10 - out;
    };
    expect(lag(100)).toBeLessThan(100 * 10 * 0.5); // follows within half the distance
  });

  it('the first sample passes through; reset starts again', () => {
    const f = createOneEuro();
    expect(f.next(42, 1000)).toBe(42);
    f.next(100, 1033);
    f.reset();
    expect(f.next(7, 2000)).toBe(7);
  });

  it('a repeated or earlier time, or a value that is not a number, repeats the last output', () => {
    const f = createOneEuro();
    f.next(10, 100);
    const a = f.next(20, 133);
    expect(f.next(999, 133)).toBe(a);
    expect(f.next(999, 50)).toBe(a);
    expect(f.next(Number.NaN, 200)).toBe(a);
    expect(f.next(30, Number.POSITIVE_INFINITY)).toBe(a);
  });

  it('a point filter is one filter per axis', () => {
    const f = createPointFilter();
    expect(f.next({ x: 5, y: 9 }, 0)).toEqual({ x: 5, y: 9 });
    const out = f.next({ x: 5, y: 109 }, 33);
    expect(out.x).toBe(5);
    expect(out.y).toBeGreaterThan(9);
    expect(out.y).toBeLessThan(109);
  });
});
