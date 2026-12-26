// The frame-rate governor (T-501, T-166): drops from the full rate to the low one when the loop's own work takes more than its
// budget of the time, and stays down. The numbers here are the documented ones (performance.md 6.2, 9.2), written out because the
// governor itself has none.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createFpsGovernor, type FpsGovernor, type GovernorParams } from '../../../src/input/head/fps-governor';

const P: GovernorParams = { fullFps: 30, lowFps: 15, budget: 0.3, windowMs: 1000 };

/** n frames `every` ms apart, each taking `work` ms, starting at `from`. Returns the time after the last one. */
function run(g: FpsGovernor, n: number, every: number, work: number, from = 1000): number {
  let t = from;
  for (let i = 0; i < n; i++) {
    g.record(t, work);
    t += every;
  }
  return t;
}

describe('the governor, by example', () => {
  it('starts at the full rate and not degraded', () => {
    const g = createFpsGovernor(P);
    expect(g.degraded()).toBe(false);
    expect(g.gapMs()).toBeCloseTo(1000 / 30, 6);
  });

  it('drops to the low rate when the work takes more than the budget over a window', () => {
    const g = createFpsGovernor(P);
    run(g, 40, 34, 20); // 59 percent of the time
    expect(g.degraded()).toBe(true);
    expect(g.gapMs()).toBeCloseTo(1000 / 15, 6);
  });

  it('stays at the full rate when the work stays inside the budget', () => {
    const g = createFpsGovernor(P);
    run(g, 400, 34, 6); // 18 percent
    expect(g.degraded()).toBe(false);
  });

  it('does not judge before a whole window has gone by', () => {
    const g = createFpsGovernor(P);
    run(g, 5, 34, 30); // 170 ms of nearly all work: too short a stretch to know
    expect(g.degraded()).toBe(false);
  });

  it('one slow frame that fills a window is over budget by itself', () => {
    const g = createFpsGovernor(P);
    g.record(1000, 1500);
    expect(g.degraded()).toBe(true);
  });

  it('a short burst inside a long quiet stretch does not drop it: only the last window counts', () => {
    const g = createFpsGovernor(P);
    const t = run(g, 100, 34, 3); // quiet
    run(g, 6, 34, 25, t); // a burst of about 200 ms
    run(g, 40, 34, 3, t + 6 * 34); // quiet again
    expect(g.degraded()).toBe(false);
  });

  it('stays down once dropped, however quiet it gets', () => {
    const g = createFpsGovernor(P);
    const t = run(g, 40, 34, 20);
    expect(g.degraded()).toBe(true);
    run(g, 400, 67, 1, t);
    expect(g.degraded()).toBe(true);
  });

  it('reset() goes back to the full rate and forgets the stretch it was judging', () => {
    const g = createFpsGovernor(P);
    run(g, 40, 34, 20);
    g.reset();
    expect(g.degraded()).toBe(false);
    expect(g.gapMs()).toBeCloseTo(1000 / 30, 6);
    run(g, 5, 34, 30); // would have tipped it over if the old stretch had been kept
    expect(g.degraded()).toBe(false);
  });

  it('ignores readings that are not numbers or are negative', () => {
    const g = createFpsGovernor(P);
    g.record(Number.NaN, 5000);
    g.record(1000, Number.NaN);
    g.record(1000, -5);
    g.record(Number.POSITIVE_INFINITY, 5);
    g.record(1000, Number.POSITIVE_INFINITY);
    expect(g.degraded()).toBe(false);
  });

  it('a clock that goes backwards starts the judging again instead of reading a negative span', () => {
    const g = createFpsGovernor(P);
    run(g, 20, 34, 20, 10_000); // 680 ms so far
    run(g, 20, 34, 20, 1000); // time jumped back: the 680 ms before it do not count towards this window
    expect(g.degraded()).toBe(false);
    run(g, 20, 34, 20, 1000 + 20 * 34);
    expect(g.degraded()).toBe(true);
  });
});

describe('the governor, for any frame spacing and any share of work', () => {
  const frames = (every: number): number => Math.ceil((P.windowMs * 2.5) / every) + 2;

  it('drops whenever the work is well over the budget (positive)', () => {
    fc.assert(
      fc.property(fc.integer({ min: 20, max: 100 }), fc.double({ min: 0.5, max: 1, noNaN: true }), fc.integer({ min: 0, max: 5000 }), (every, share, from) => {
        const g = createFpsGovernor(P);
        run(g, frames(every), every, share * every, from);
        expect(g.degraded()).toBe(true);
      }),
    );
  });

  it('never drops while the work is well inside the budget (negative control)', () => {
    fc.assert(
      fc.property(fc.integer({ min: 20, max: 100 }), fc.double({ min: 0, max: 0.2, noNaN: true }), fc.integer({ min: 0, max: 5000 }), (every, share, from) => {
        const g = createFpsGovernor(P);
        run(g, frames(every), every, share * every, from);
        expect(g.degraded()).toBe(false);
        expect(g.gapMs()).toBeCloseTo(1000 / P.fullFps, 6);
      }),
    );
  });

  it('is never undone by later readings, whatever they are', () => {
    fc.assert(
      fc.property(fc.array(fc.tuple(fc.integer({ min: 0, max: 200 }), fc.double({ min: 0, max: 200, noNaN: true })), { maxLength: 80 }), (later) => {
        const g = createFpsGovernor(P);
        let t = run(g, 40, 34, 25);
        expect(g.degraded()).toBe(true);
        for (const [dt, work] of later) {
          t += dt;
          g.record(t, work);
          expect(g.degraded()).toBe(true);
        }
      }),
    );
  });

  it('the gap is always one of the two documented ones', () => {
    fc.assert(
      fc.property(fc.array(fc.tuple(fc.integer({ min: 0, max: 300 }), fc.double({ min: 0, max: 300, noNaN: true })), { maxLength: 80 }), (readings) => {
        const g = createFpsGovernor(P);
        let t = 0;
        for (const [dt, work] of readings) {
          t += dt;
          g.record(t, work);
          expect([1000 / P.fullFps, 1000 / P.lowFps].some((gap) => Math.abs(g.gapMs() - gap) < 1e-9)).toBe(true);
        }
      }),
    );
  });
});
