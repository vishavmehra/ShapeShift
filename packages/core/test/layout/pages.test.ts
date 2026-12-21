// D-64: a split step's plans carry `page: { index, count }`; an unsplit step's plans omit it.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createPlanCache, planKey } from '../../src/layout/cache';
import { solve } from '../../src/layout/solver';
import type { SolveInput, Solved } from '../../src/layout/spec';
import { derive } from '../../src/derive/derive';
import type { ScreenPlan } from '../../src/types';
import { profileArb } from '../derive/arbitraries';
import { FULL_CATALOG, derivedFor, field, stepArb, stepOf, viewportArb } from './fixtures';

const ok = (input: SolveInput): Solved => {
  const r = solve(input);
  if (!r.ok) throw new Error(`solve failed: ${r.reason}`);
  return r.value;
};
const fieldNames = (p: ScreenPlan): (string | undefined)[] =>
  p.nodes.filter((n) => n.bind?.field !== undefined).map((n) => n.bind?.field);

describe('plan pages (D-64)', () => {
  it('index and count are consistent: 0..count-1 in order, count = number of plans, at least 2', () => {
    fc.assert(
      fc.property(stepArb(), profileArb, viewportArb, (step, profile, viewportHeightPx) => {
        const { plans } = ok({ step, derived: derive(profile), catalog: FULL_CATALOG, viewportHeightPx });
        if (plans.length === 1) {
          expect('page' in (plans[0] as ScreenPlan)).toBe(false);
          return;
        }
        plans.forEach((p, i) => {
          expect(p.page).toEqual({ index: i, count: plans.length });
          expect(p.page?.count).toBeGreaterThanOrEqual(2);
        });
      }),
      { numRuns: 500 },
    );
  });

  it('the pages of a step cover every field exactly once, in order, with none empty', () => {
    fc.assert(
      fc.property(stepArb(), profileArb, viewportArb, (step, profile, viewportHeightPx) => {
        const { plans } = ok({ step, derived: derive(profile), catalog: FULL_CATALOG, viewportHeightPx });
        const byPage = [...plans].sort((p, q) => (p.page?.index ?? 0) - (q.page?.index ?? 0));
        expect(byPage.flatMap(fieldNames)).toEqual(step.fields.map((f) => f.name));
        if (plans.length > 1) for (const p of plans) expect(fieldNames(p).length).toBeGreaterThanOrEqual(1);
      }),
      { numRuns: 500 },
    );
  });

  it('every page keeps the same step, class and h1 copy key', () => {
    fc.assert(
      fc.property(stepArb(), profileArb, viewportArb, (step, profile, viewportHeightPx) => {
        const derived = derive(profile);
        const { plans } = ok({ step, derived, catalog: FULL_CATALOG, viewportHeightPx });
        for (const p of plans) {
          expect([p.step, p.class]).toEqual([step.step, derived.classId]);
          expect(p.nodes[0]).toMatchObject({ c: 'ss-heading', level: 1, text: step.title });
        }
      }),
    );
  });

  it('one-step splits five fields into five pages; lean keeps one screen and no page key', () => {
    const step = stepOf([0, 1, 2, 3, 4].map((i) => field(i, 'text')));
    const one = ok({ step, derived: derivedFor('one-step', 150), catalog: FULL_CATALOG, viewportHeightPx: 800 });
    expect(one.plans.map((p) => p.page)).toEqual([0, 1, 2, 3, 4].map((index) => ({ index, count: 5 })));
    const lean = ok({ step, derived: derivedFor('keyboard-fast', 150), catalog: FULL_CATALOG, viewportHeightPx: 2400 });
    expect(lean.plans).toHaveLength(1);
    expect('page' in (lean.plans[0] as ScreenPlan)).toBe(false);
  });

  it('a step with no fields has one page and no page key', () => {
    const { plans } = ok({ step: stepOf([]), derived: derivedFor('one-step', 150), catalog: FULL_CATALOG, viewportHeightPx: 800 });
    expect(plans).toHaveLength(1);
    expect('page' in (plans[0] as ScreenPlan)).toBe(false);
  });

  it('the cache keeps the page and the plan key is unchanged by it', () => {
    const input: SolveInput = {
      step: stepOf([0, 1, 2].map((i) => field(i, 'text'))),
      derived: derivedFor('one-step', 150),
      catalog: FULL_CATALOG,
      viewportHeightPx: 800,
    };
    const cache = createPlanCache(() => 0);
    const solved = ok(input);
    cache.set(planKey(input), solved);
    expect(cache.get(planKey(input))?.plans.map((p) => p.page)).toEqual(solved.plans.map((p) => p.page));
  });

  it('deterministic: the same input gives the same pages', () => {
    const input: SolveInput = {
      step: stepOf([0, 1, 2, 3].map((i) => field(i, 'text'))),
      derived: derivedFor('large-simple', 240),
      catalog: FULL_CATALOG,
      viewportHeightPx: 800,
    };
    expect(ok(input)).toEqual(ok(structuredClone(input)));
  });
});
