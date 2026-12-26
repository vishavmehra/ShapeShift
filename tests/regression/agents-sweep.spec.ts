/**
 * T-432 (design-doc §31, testing.md §8 "Regression agents"): the regression sweep the hotel ships (sites/hotel/attest/regression.json, written by
 * `shapeshift regress`) meets its target: the shaped screens complete the booking in at least 95% of trials for each agent at every point of the
 * default sweep, and the effort ratio against the AA-clean original is reported at every point and is the ratio of the two efforts the file holds.
 * The agents here are the four that score (pointer, head, memory, reader). The Hindi-only reader reads and does not score (`shapeshift hindi`), and
 * "no audio" is a browser test of the product: tests/e2e/hindi-persona.spec.ts and tests/e2e/no-audio-agent.spec.ts, not rows of this file.
 * The sweep is a model of constrained use, never evidence of human outcomes: the file says so, and so does this spec.
 */
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

/** design-doc §31, "Regression-agent completion (shaped)": at least 95% for each agent across the default sweep. */
const COMPLETION_TARGET = 0.95;
const SWEEP: Record<string, readonly (number | null)[]> = { pointer: [4, 9, 14, 19, 24], head: [4, 9, 14, 19, 24], memory: [2, 3, 4, 5], reader: [null] };

interface Point { param: number | null; completion: { shaped: number; solver: number; aa: number }; effort: { shaped: number; solver: number; aa: number }; ratio: { aa: number; solver: number } }
interface Report { v: number; note: string; agents: { agent: string; unit: string; points: Point[] }[] }
const report = JSON.parse(readFileSync(new URL('../../sites/hotel/attest/regression.json', import.meta.url), 'utf8')) as Report;

test('the sweep holds the four scoring agents at their default points, and says it is not about people', () => {
  expect(report.note).toBe('not-human-outcomes');
  expect(report.agents.map((a) => a.agent)).toEqual(Object.keys(SWEEP));
  for (const a of report.agents) expect(a.points.map((p) => p.param), `${a.agent} sweep points`).toEqual(SWEEP[a.agent]);
});

for (const [agent, params] of Object.entries(SWEEP)) {
  test(`${agent}: shaped completion is at least ${COMPLETION_TARGET * 100}% at every point, and the effort ratio against the AA original is the two efforts divided`, () => {
    const points = report.agents.find((a) => a.agent === agent)?.points ?? [];
    expect(points.length, `${agent} points`).toBe(params.length);
    for (const p of points) {
      const at = `${agent} at ${String(p.param)}`;
      expect(p.completion.shaped, `${at}: shaped completion`).toBeGreaterThanOrEqual(COMPLETION_TARGET);
      expect(p.effort.aa, `${at}: effort of the original`).toBeGreaterThan(0);
      expect(p.ratio.aa, `${at}: ratio against the original`).toBeCloseTo(p.effort.shaped / p.effort.aa, 2);
      expect(Number.isFinite(p.ratio.solver), `${at}: ratio against the solver's own layout`).toBe(true);
    }
  });
}
