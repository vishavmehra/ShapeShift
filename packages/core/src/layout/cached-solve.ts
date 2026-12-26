// The plan cache in front of the solver (architecture §6 "Plan cache (local)", T-499). `solve` is pure, and `planKey` is the canonical JSON of every
// input it reads, so an equal key is an equal answer: the second visit of a screen (Back, a mode switch and back, a reload of the same step) is not solved again.
// Memory only (D-62, D-50): the cache lives as long as the shell that made it and is emptied when that shell stops (Forget me, "Back to my version").
// A hit comes back with every plan marked `source: 'cache'`; `source` is not part of a plan's hash, so nothing downstream treats it differently.
import { planKey, type PlanCache } from './cache';
import { solve } from './solver';
import type { SolveInput, SolveResult } from './spec';

export type Solver = (input: SolveInput) => SolveResult;

/** `solve`, remembered in `cache`. A failure is never cached: the next call looks again. */
export function cachedSolve(cache: PlanCache): Solver {
  return (input) => {
    const key = planKey(input);
    const hit = cache.get(key);
    if (hit !== undefined) return { ok: true, value: hit };
    const solved = solve(input);
    if (solved.ok) cache.set(key, solved.value);
    return solved;
  };
}
