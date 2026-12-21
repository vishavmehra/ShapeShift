import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { analyticFailures, analyticResult } from '../../src/audit/analytic';
import type { AnalyticFacts, AnalyticLimits } from '../../src/audit/analytic';

const limits: AnalyticLimits = { minTargetPx: 64, maxLiveRegions: 2 };
const good: AnalyticFacts = {
  controls: [{ name: 'Choose Garden room', width: 120, height: 64 }],
  headings: [1, 2, 3],
  liveRegions: 1,
  positiveTabIndex: 0,
};

describe('analyticFailures', () => {
  it('passes a clean screen', () => {
    expect(analyticFailures(good, limits)).toEqual([]);
    expect(analyticResult([])).toBe('pass');
  });

  const bad: [string, AnalyticFacts, string][] = [
    ['target too narrow', { ...good, controls: [{ name: 'a', width: 63, height: 64 }] }, 'target-size'],
    ['target too short', { ...good, controls: [{ name: 'a', width: 64, height: 40 }] }, 'target-size'],
    ['no accessible name', { ...good, controls: [{ name: '  ', width: 80, height: 80 }] }, 'control-name'],
    ['positive tabindex', { ...good, positiveTabIndex: 1 }, 'focus-order'],
    ['no h1', { ...good, headings: [2, 3] }, 'heading-one'],
    ['two h1', { ...good, headings: [1, 1] }, 'heading-one'],
    ['skipped heading level', { ...good, headings: [1, 3] }, 'heading-order'],
    ['three live regions', { ...good, liveRegions: 3 }, 'live-regions'],
  ];
  it.each(bad)('fails on %s', (_n, facts, rule) => {
    expect(analyticFailures(facts, limits)).toContain(rule);
    expect(analyticResult(analyticFailures(facts, limits))).toBe('fail');
  });

  it('headings may go back up by any amount, only down by one', () => {
    expect(analyticFailures({ ...good, headings: [1, 2, 3, 2, 3, 2] }, limits)).toEqual([]);
    expect(analyticFailures({ ...good, headings: [1, 2, 3, 1 + 1, 5] }, limits)).toContain('heading-order');
  });

  it('a control is fine exactly at the limit and fails one pixel under (property)', () => {
    fc.assert(
      fc.property(fc.integer({ min: 24, max: 120 }), (min) => {
        const ok = analyticFailures({ ...good, controls: [{ name: 'a', width: min, height: min }] }, { ...limits, minTargetPx: min });
        const under = analyticFailures({ ...good, controls: [{ name: 'a', width: min - 1, height: min }] }, { ...limits, minTargetPx: min });
        return ok.length === 0 && under.includes('target-size');
      }),
    );
  });
});
