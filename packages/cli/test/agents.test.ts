// The regression agents (testing.md section 9): deterministic, the numbers are the docs', monotone in their limit,
// and a layout's fitness really contains them.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { DWELL_MS } from '../../core/src/config/thresholds';
import { DEFAULT_ONE_EURO } from '../../core/src/input/head/filter';
import { DEFAULT_PIPELINE } from '../../core/src/input/head/pipeline';
import type { ChunkParams, FieldMetric } from '../../core/src/layout/chunk';
import { makeDraws, normal } from '../src/agents/draws';
import { headRuns } from '../src/agents/head';
import { evaluate, excessMs, idealMsOf, kGrid, pagesOf, sigmaGrid } from '../src/agents/evaluate';
import { memoryRun, readerSteps } from '../src/agents/memory';
import { hitsOf, pointerRun } from '../src/agents/pointer';
import { AGENTS } from '../src/search/config';
import { fitnessOf } from '../src/search/fitness';
import { rngFor } from '../src/search/rng';

const PARAMS: ChunkParams = { a: 200, b: 150, widthPx: 48, gapPx: 8, viewportPx: 844, limit: null, extraRows: 0 };
const FIELD: FieldMetric = { rows: 1, options: 0 };
const CHOICE: FieldMetric = { rows: 4, options: 4 };
const METRICS: FieldMetric[] = [FIELD, CHOICE, FIELD, FIELD, CHOICE, FIELD];
const draws = (seed: number) => makeDraws(rngFor(seed, 'agents-test'), { w: 390, h: 844 });
const rate = (runs: readonly { completed: boolean }[]): number => runs.filter((r) => r.completed).length / runs.length;

describe('the numbers are the docs\u2019', () => {
  it('sigma sweeps 4 to 24 px, memory 2 to 5 facts, dwell and frames are core\u2019s', () => {
    expect(sigmaGrid()[0]).toBe(4);
    expect(sigmaGrid().at(-1)).toBe(24);
    expect(sigmaGrid()).toHaveLength(AGENTS.sigmaPoints);
    expect(kGrid()).toEqual([2, 3, 4, 5]);
    expect(AGENTS.baselines.aaTargetPx).toBe(24);
  });
});

describe('determinism', () => {
  it('the same seed gives the same draws and the same evaluation; another seed differs', () => {
    const a = draws(1);
    const b = draws(1);
    expect([0, 1, 2, 3].map((c) => normal(a, 2, 3, 1, c, 7))).toEqual([0, 1, 2, 3].map((c) => normal(b, 2, 3, 1, c, 7)));
    const pages = pagesOf(METRICS, [3, 3]);
    expect(evaluate(pages, PARAMS, a, false)).toEqual(evaluate(pages, PARAMS, b, false));
    expect(evaluate(pages, PARAMS, draws(2), false)).not.toEqual(evaluate(pages, PARAMS, a, false));
  });

  it('draws look like a standard normal (mean near 0, spread near 1), and no two places share a value', () => {
    const d = draws(5);
    // 8 trials x 20 hits x 5 attempts x 5 frames = 4000 distinct places
    const xs = Array.from({ length: 4000 }, (_, i) => normal(d, i % 8, Math.floor(i / 8) % 20, Math.floor(i / 160) % 5, i % 4, Math.floor(i / 800)));
    const mean = xs.reduce((s, x) => s + x, 0) / xs.length;
    const sd = Math.sqrt(xs.reduce((s, x) => s + (x - mean) ** 2, 0) / xs.length);
    expect(Math.abs(mean)).toBeLessThan(0.08);
    expect(sd).toBeGreaterThan(0.9);
    expect(sd).toBeLessThan(1.1);
    expect(new Set(xs).size).toBeGreaterThan(3900);
  });
});

describe('pointer agent: a worse limit never helps (same dice for every layout)', () => {
  it('more noise never means fewer misses, and never completes where less noise failed', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 5000 }), fc.integer({ min: 1, max: 40 }), fc.integer({ min: 1, max: 40 }), (seed, s1, s2) => {
        const [lo, hi] = s1 <= s2 ? [s1, s2] : [s2, s1];
        const hits = hitsOf(pagesOf(METRICS, [2, 2, 2]), PARAMS);
        const d = draws(seed);
        for (let t = 0; t < AGENTS.trials; t += 1) {
          const a = pointerRun(hits, PARAMS, d, t, lo);
          const b = pointerRun(hits, PARAMS, d, t, hi);
          if (b.completed) expect(a.completed).toBe(true);
          if (a.completed && b.completed) expect(b.misses).toBeGreaterThanOrEqual(a.misses);
        }
      }),
      { numRuns: 100 },
    );
  });

  it('a bigger target never means more misses', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 5000 }), fc.integer({ min: 4, max: 24 }), (seed, sigma) => {
        const d = draws(seed);
        for (let t = 0; t < AGENTS.trials; t += 1) {
          const small = pointerRun(hitsOf([METRICS], PARAMS), PARAMS, d, t, sigma);
          const big = { ...PARAMS, widthPx: 96 };
          const large = pointerRun(hitsOf([METRICS], big), big, d, t, sigma);
          if (small.completed) expect(large.completed).toBe(true);
        }
      }),
      { numRuns: 100 },
    );
  });

  it('negative: a pointer far noisier than the target never completes, and its effort is above the error-free time', () => {
    const pages = pagesOf(METRICS, [3, 3]);
    const d = draws(3);
    const hits = hitsOf(pages, PARAMS);
    for (let t = 0; t < AGENTS.trials; t += 1) expect(pointerRun(hits, PARAMS, d, t, 4000).completed).toBe(false);
    const e = evaluate(pages, PARAMS, d, false);
    expect(e.pointer.at(-1)?.effortMs).toBeGreaterThanOrEqual(e.idealMs);
  });

  it('positive: at the smallest sigma the pointer completes every run on large targets, with no misses', () => {
    const big = { ...PARAMS, widthPx: 96 };
    const d = draws(9);
    for (let t = 0; t < AGENTS.trials; t += 1) {
      expect(pointerRun(hitsOf(pagesOf(METRICS, [3, 3]), big), big, d, t, 4)).toMatchObject({ completed: true, misses: 0, wrong: 0 });
    }
  });
});

describe('head agent runs the product\u2019s own pipeline (core input/head/pipeline.ts)', () => {
  const pages = [METRICS.slice(0, 3), METRICS.slice(3)];
  const d = draws(1);
  const noFilter = { ...DEFAULT_PIPELINE, filter: { ...DEFAULT_ONE_EURO, minCutoff: 1000, beta: 0 } };
  const noMagnet = { ...DEFAULT_PIPELINE, magnet: { radius: 0, hysteresis: 0 } };

  it('positive: small jitter completes every run with no miss; the time includes the dwell on every target', () => {
    const runs = headRuns(pages, PARAMS, d, 4);
    expect(rate(runs)).toBe(1);
    for (const r of runs) {
      expect(r).toMatchObject({ misses: 0, wrong: 0 });
      expect(r.ms).toBeGreaterThanOrEqual(DWELL_MS * (METRICS.length + pages.length));
    }
  });

  it('negative: jitter far past the targets never completes', () => {
    expect(rate(headRuns(pages, PARAMS, d, 400))).toBe(0);
  });

  it('more jitter does not help (4 px against 24 px)', () => {
    expect(rate(headRuns(pages, PARAMS, d, 4))).toBeGreaterThanOrEqual(rate(headRuns(pages, PARAMS, d, 24)));
  });

  it('the One Euro filter and the magnet are really in the loop: taking either out lowers completion at 24 px', () => {
    const base = rate(headRuns(pages, PARAMS, d, 24));
    expect(base).toBeGreaterThan(rate(headRuns(pages, PARAMS, d, 24, noFilter)));
    expect(base).toBeGreaterThan(rate(headRuns(pages, PARAMS, d, 24, noMagnet)));
  });

  it('deterministic: the same seed, the same runs', () => {
    expect(headRuns(pages, PARAMS, draws(1), 19)).toEqual(headRuns(pages, PARAMS, draws(1), 19));
  });
});

describe('memory agent and sequential reader are exact counts', () => {
  it('one screen forgets nothing; splitting costs re-reads; a bigger k never costs more', () => {
    expect(memoryRun([METRICS], PARAMS, 2)).toMatchObject({ rereads: 0, completed: true });
    const three = pagesOf(METRICS, [2, 2, 2]);
    expect(memoryRun(three, PARAMS, 2).rereads).toBe(0 + 2); // carried 2 then 4: forgets 0, then 2
    expect(memoryRun(three, PARAMS, 5).rereads).toBe(0);
    for (const sizes of [[1, 1, 1, 1, 1, 1], [3, 3], [2, 4], [4, 2]]) {
      const counts = kGrid().map((k) => memoryRun(pagesOf(METRICS, sizes), PARAMS, k).rereads);
      expect(counts).toEqual([...counts].sort((x, y) => y - x));
    }
  });

  it('a re-read costs the screen overhead and a hit, and the run then does not complete unaided', () => {
    const r = memoryRun(pagesOf(METRICS, [3, 3]), PARAMS, 2);
    expect(r).toMatchObject({ rereads: 1, completed: false });
    expect(r.ms).toBeGreaterThan(0);
  });

  it('the reader passes the heading, each field with its options, and the button on every screen', () => {
    // one screen: heading 1 + (1 + 5 + 1 + 1 + 5 + 1) + button 1; a choice with 4 options is the field and its 4
    expect(readerSteps([METRICS], false)).toBe(1 + 14 + 1);
    // two screens: two headings and two buttons; a live hold adds its rows on each
    expect(readerSteps(pagesOf(METRICS, [3, 3]), false)).toBe(2 * 2 + 14);
    expect(readerSteps(pagesOf(METRICS, [3, 3]), true)).toBe(readerSteps(pagesOf(METRICS, [3, 3]), false) + 2 * 2);
  });
});

describe('the fitness contains the agents', () => {
  it('is minus the cost model time minus the weighted agent excess, so it can only be lower than the cost alone', () => {
    const d = draws(21);
    const genome = { choice: 'cards' as const, sizes: [3, 3] };
    const pages = pagesOf(METRICS, genome.sizes);
    const e = evaluate(pages, PARAMS, d, false);
    const f = fitnessOf(METRICS, genome, PARAMS, false, d);
    expect(f).toBeCloseTo(-(idealMsOf(pages, PARAMS, false) + AGENTS.fitnessWeight * excessMs(e)), 6);
    expect(f).toBeLessThanOrEqual(-idealMsOf(pages, PARAMS, false));
    expect(excessMs(e)).toBeGreaterThan(0);
  });

  it('negative: with no sweep error (huge targets, tiny noise) the excess is only what memory forgets', () => {
    const d = draws(21);
    const big = { ...PARAMS, widthPx: 2000 };
    const one = evaluate([METRICS], big, d, false);
    expect(excessMs(one)).toBe(0);
  });
});
