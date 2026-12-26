// T-499: the solver behind the plan cache (layout/cached-solve.ts). Equal inputs are one entry, so the second visit of a screen is not solved again;
// a different input is a different entry; a failure is never remembered. Memory only (D-62): `clear` empties it.
import { describe, expect, it } from 'vitest';
import { createPlanCache } from '../../src/layout/cache';
import { cachedSolve } from '../../src/layout/cached-solve';
import { solve } from '../../src/layout/solver';
import type { SolveInput } from '../../src/layout/spec';
import type { ScreenPlan } from '../../src/types';
import { FULL_CATALOG, catalogOf, derivedFor, field, stepOf } from './fixtures';

const input = (viewportHeightPx = 800): SolveInput => ({ step: stepOf([field(0, 'text'), field(1, 'choice', 5)]), derived: derivedFor('large-simple', 240), catalog: FULL_CATALOG, viewportHeightPx });
const plansOf = (r: ReturnType<typeof solve>): readonly ScreenPlan[] => {
  if (!r.ok) throw new Error(r.reason);
  return r.value.plans;
};
/** The plans with `source` blanked: a cache hit is the same plans, marked differently. */
const bare = (plans: readonly ScreenPlan[]): string => JSON.stringify(plans.map((p) => ({ ...p, source: '' })));

describe('cachedSolve', () => {
  it('gives the solver\'s own answer the first time, and the same plans marked "cache" every time after', () => {
    const cache = createPlanCache(() => 0);
    const solver = cachedSolve(cache);
    const first = plansOf(solver(input()));
    expect(first.every((p) => p.source !== 'cache')).toBe(true);
    expect(cache.size).toBe(1);
    const again = plansOf(solver(input()));
    expect(again.every((p) => p.source === 'cache')).toBe(true);
    expect(bare(again)).toBe(bare(first));
    expect(bare(plansOf(solve(input())))).toBe(bare(first)); // and what the solver says is what the cache gave
    expect(cache.size).toBe(1);
  });

  it('keeps a different input apart: another window height is another entry, solved afresh', () => {
    const cache = createPlanCache(() => 0);
    const solver = cachedSolve(cache);
    solver(input(800));
    const other = plansOf(solver(input(500)));
    expect(other.every((p) => p.source !== 'cache')).toBe(true);
    expect(cache.size).toBe(2);
  });

  it('never remembers a failure: the next call looks again', () => {
    const cache = createPlanCache(() => 0);
    const solver = cachedSolve(cache);
    const bad: SolveInput = { ...input(), catalog: catalogOf('ss-button') };
    expect(solver(bad)).toMatchObject({ ok: false });
    expect(cache.size).toBe(0);
    expect(solver(bad)).toMatchObject({ ok: false });
  });

  it('is emptied by clear (Forget me): the next visit is solved again', () => {
    const cache = createPlanCache(() => 0);
    const solver = cachedSolve(cache);
    solver(input());
    cache.clear();
    expect(cache.size).toBe(0);
    expect(plansOf(solver(input())).every((p) => p.source !== 'cache')).toBe(true);
  });
});
