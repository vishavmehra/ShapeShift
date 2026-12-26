// Solve a run of collect steps as one screen, if it fits one screen (D-156). Pure and deterministic.
// A merged screen is only worth it while it stays ONE page: on a window too short for it the solver would cut
// it into parts, and parts of a merged screen would have to answer several steps across pages. So the run
// is tried whole, then one step shorter, and so on; if no merged form fits one page the first step is solved
// alone, exactly as before. Large-simple (a few fields a screen) takes what fits its limit; one-step never merges (merge.ts).
import type { CopyKey } from '../types';
import { mergeForms } from './merge';
import { solve } from './solver';
import type { Solver } from './cached-solve';
import type { ScreenSpec, SolveError, SolveInput, Solved, StepSpec } from './spec';

export type RunResult =
  | {
      readonly ok: true;
      readonly value: Solved;
      /** The spec that was solved: the merged form, or the first step alone. The layout report (layout/why.ts) reads its step and fields. */
      readonly spec: ScreenSpec;
      /** How many steps the screen holds, from the first on (at least 1). */
      readonly count: number;
    }
  | { readonly ok: false; readonly reason: SolveError; readonly detail?: string };

/** The steps that may follow the first onto its screen, in order, and the heading of the screen they make. */
export interface RunOffer {
  readonly rest: readonly StepSpec[];
  readonly title: CopyKey;
}

/**
 * `first` is the step on show; `run` the steps after it that may share its screen (none for a review, an info
 * screen, or when the flow offers none); `input.step` is ignored. Any screen kind comes back with `count`.
 * `solver` is `solve` unless the shell hands in the cached one (T-499).
 */
export function solveRun(first: ScreenSpec, run: RunOffer | undefined, input: Omit<SolveInput, 'step'>, solver: Solver = solve): RunResult {
  if (run !== undefined && (first.kind === undefined || first.kind === 'form')) {
    const widest = mergeForms(first, run.rest, input.derived, run.title).count;
    for (let k = widest; k >= 2; k--) {
      const merged = mergeForms(first, run.rest.slice(0, k - 1), input.derived, run.title);
      const r = solver({ ...input, step: merged.spec });
      if (r.ok && r.value.plans.length === 1) return { ok: true, value: r.value, spec: merged.spec, count: merged.count };
    }
  }
  const alone = solver({ ...input, step: first });
  return alone.ok ? { ok: true, value: alone.value, spec: first, count: 1 } : alone;
}
