import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLatestThrottle } from '../../src/catalog/announce-throttle';

const GAP = 250; // config-and-thresholds.md §10B ANNOUNCE_MIN_GAP_MS

function harness(gap = GAP) {
  const applied: { at: number; value: string }[] = [];
  const throttle = createLatestThrottle(gap, (value) => applied.push({ at: Date.now(), value }), () => Date.now());
  return { applied, throttle };
}

describe('createLatestThrottle', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('applies the first value immediately', () => {
    const { applied, throttle } = harness();
    throttle.push('A');
    expect(applied).toEqual([{ at: 0, value: 'A' }]);
  });

  it('collapses updates inside the gap into the newest and applies it when the gap ends', () => {
    const { applied, throttle } = harness();
    throttle.push('A');
    vi.advanceTimersByTime(50);
    throttle.push('B');
    vi.advanceTimersByTime(50);
    throttle.push('C');
    vi.advanceTimersByTime(149);
    expect(applied.map((a) => a.value)).toEqual(['A']);
    vi.advanceTimersByTime(1);
    expect(applied).toEqual([
      { at: 0, value: 'A' },
      { at: GAP, value: 'C' },
    ]);
  });

  it('applies immediately again once the gap has passed with nothing pending', () => {
    const { applied, throttle } = harness();
    throttle.push('A');
    vi.advanceTimersByTime(GAP + 10);
    throttle.push('B');
    expect(applied.map((a) => a.value)).toEqual(['A', 'B']);
  });

  it('cancel drops the waiting value', () => {
    const { applied, throttle } = harness();
    throttle.push('A');
    throttle.push('B');
    throttle.cancel();
    vi.advanceTimersByTime(GAP * 4);
    expect(applied.map((a) => a.value)).toEqual(['A']);
  });

  it('re-arms instead of breaking the gap when a timer fires early', () => {
    let clock = 0;
    const applied: string[] = [];
    const throttle = createLatestThrottle(GAP, (v) => applied.push(v), () => clock);
    throttle.push('A');
    clock = 100;
    throttle.push('B');
    // The timer fires at +150 fake ms, but the injected clock says only 200 ms have passed.
    clock = 200;
    vi.advanceTimersByTime(150);
    expect(applied).toEqual(['A']);
    clock = 250;
    vi.advanceTimersByTime(50);
    expect(applied).toEqual(['A', 'B']);
  });

  it('property: applied updates are always >= gap apart, only pushed values are applied, the newest wins', () => {
    fc.assert(
      fc.property(
        fc.array(fc.record({ wait: fc.integer({ min: 0, max: 600 }), value: fc.string({ minLength: 1 }) }), {
          minLength: 1,
          maxLength: 25,
        }),
        (steps) => {
          vi.clearAllTimers();
          vi.setSystemTime(0);
          const { applied, throttle } = harness();
          for (const step of steps) {
            vi.advanceTimersByTime(step.wait);
            throttle.push(step.value);
          }
          vi.advanceTimersByTime(GAP);
          const pushed = new Set(steps.map((s) => s.value));
          let previous: number | null = null;
          for (const a of applied) {
            if (!pushed.has(a.value)) return false;
            if (previous !== null && a.at - previous < GAP) return false;
            previous = a.at;
          }
          return applied.at(-1)?.value === steps.at(-1)?.value;
        },
      ),
    );
  });
});
