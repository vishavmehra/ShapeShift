// The screen that asks a run of collect steps at once (D-156, design-doc §6.3 and §28). PURE.
// runs.ts says which steps sit next to each other; layout/merge.ts says what may share a screen (not one-step,
// no choice, no mixing of personal and ordinary fields) and merge-solve.ts puts as many as fit on one page. What is left
// for here is the one thing neither knows: the run's HEADING. It is the first step's title key plus `.run`
// (`step.dates.title.run`), a key the site wrote in its copy table, the way a `.plain` variant is. No key, no
// merge: the engine never makes up a heading, so a site that did not write one keeps one step per screen.
import { mergeForms, sharesScreens } from '../layout/merge';
import type { StepSpec } from '../layout/spec';
import type { CopyKey, Derived, StepId } from '../types';
import { runFrom } from './runs';
import { buildStepSpec } from './step-spec';
import type { StepSpecContext } from './step-spec';

/** Suffix of the copy key that names a merged screen, after the first step's `title_key`. */
export const RUN_TITLE_SUFFIX = '.run';

export interface RunOffer {
  /** The steps after the first that may follow it onto one screen, with their specs, in order. */
  readonly rest: readonly StepSpec[];
  readonly title: CopyKey;
  /** The first step's id, then the ids of `rest`. */
  readonly ids: readonly StepId[];
  /** How many of them the layout lets share the screen (at least 1; the solver may take fewer, never more). */
  readonly count: number;
}

/** What `stepId`'s screen may hold besides its own step, or undefined when the mode, the flow or the heading says one step. */
export function runOffer(stepId: StepId, ctx: StepSpecContext, derived: Derived): RunOffer | undefined {
  if (!sharesScreens(derived)) return undefined;
  const run = runFrom(ctx.graph, stepId);
  const head = run[0];
  if (run.length < 2 || head?.title_key === undefined) return undefined;
  const title = `${head.title_key}${RUN_TITLE_SUFFIX}` as CopyKey;
  if (ctx.hasCopy?.(title) !== true) return undefined; // opt in by writing the heading
  const specs: StepSpec[] = [];
  for (const s of run) {
    const got = buildStepSpec(s.id, ctx);
    // A step whose spec fails to build is reported when the visitor reaches it; the run stops before it.
    if (!got.ok || (got.spec.kind !== undefined && got.spec.kind !== 'form')) break;
    specs.push(got.spec);
  }
  const [first, ...rest] = specs;
  if (first === undefined || rest.length === 0) return undefined;
  const count = mergeForms(first, rest, derived, title).count;
  return { rest, title, ids: run.slice(0, specs.length).map((s) => s.id), count };
}

/**
 * The step whose screen holds `id` for this visitor: `id` itself, or the first step of the merged screen it is
 * part of. Back lands here, so one Back leaves a merged screen whole instead of walking its steps one by one.
 * `held` says how many steps the screen that starts at a step holds; without it the layout's offer stands.
 */
export function screenStart(id: StepId, ctx: StepSpecContext, derived: Derived, held?: (first: StepId) => number): StepId {
  if (!sharesScreens(derived)) return id;
  // The run that holds `id` and starts earliest (every candidate is a collect step whose run reaches `id`).
  const starts = ctx.graph.steps
    .map((s) => runFrom(ctx.graph, s.id))
    .filter((run) => run.some((s) => s.id === id))
    .sort((a, b) => b.length - a.length);
  const run = starts[0] ?? [];
  const at = run.findIndex((s) => s.id === id);
  for (let i = 0; i < run.length; ) {
    const here = run[i];
    if (here === undefined) break;
    // What the screen really holds is what the solver kept on its page, which is never more than the offer (large-simple cuts at its limit).
    const count = held?.(here.id) ?? runOffer(here.id, ctx, derived)?.count ?? 1;
    if (at < i + count) return here.id;
    i += count;
  }
  return id;
}
