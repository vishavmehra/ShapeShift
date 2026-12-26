// FlowStep to checked plans for every step that has a screen (collect, choose, info, review,
// result): step-spec, solve, checkPlan per page. No model anywhere (R2). A step with no screen of
// its own (read, write, irreversible) is never asked for one.
import { checkPlan } from '../compile/check-plan';
import type { ReviewContext } from '../compile/invariants/complete-review';
import type { ValidateFn } from '../compile/validate';
import { buildEmptySpec, emptyFields, hasEmptyScreen } from '../flow/empty-spec';
import { originalFields } from '../flow/original-fields';
import { runOffer, screenStart } from '../flow/run-screen';
import type { TeachBackSpec } from '../flow/teachback';
import { hasNoScreen, stayOf, stayStart } from '../flow/stay';
import { nextOf } from '../flow/state';
import { buildStepSpec, hasOwnScreen, type SpecCopy, type StepSpecContext } from '../flow/step-spec';
import { writesOwnScreen } from '../flow/write-screen';
import type { Solver } from '../layout/cached-solve';
import { solveRun } from '../layout/merge-solve';
import { solve } from '../layout/solver';
import type { CatalogView, HoldSpec } from '../layout/spec';
import type { ActionName, CopyKey, Derived, FlowStep, ScreenPlan, SsError, StepId } from '../types';
import { SUMMARY_KEYS, withSummary } from './errors';
import { planContextFor, type PlanBasis } from './plan-context';
import { noteLayout } from './plan-layout';
import { createStayPages } from './stay-pages';
import type { ScreenSource, ScreensResult } from './surface';
import { createTeachScreen } from './teachback-screen';

/**
 * What I8 needs to judge a review of one irreversible action: the site's `reviewDetails` keys
 * (contracts.js, D-39), their aliases to data fields, and the price fields of the quote now shown
 * (`priceFieldsOf`). The site's glue supplies it; without it a review fails closed.
 */
export type ReviewBasis = Omit<ReviewContext, 'copy'>;

export interface ScreensDeps extends PlanBasis {
  /** The site's copy for labels, hints, choices, review groups and info text (D-69). */
  readonly spec?: SpecCopy;
  readonly catalogView: CatalogView;
  /** The plan validator: precompiled in the browser (the CSP has no unsafe-eval). */
  readonly validatePlan: ValidateFn;
  /** Window height in px, read when a screen is built (the solver never assumes one). */
  readonly viewportHeightPx: () => number;
  /** For a review step: the basis for the action it commits (`for`). */
  readonly review?: (action: ActionName) => ReviewBasis | undefined;
  /** The question asked before the irreversible action (one-step). Absent: the site asks none. */
  readonly teachBack?: TeachBackSpec;
  /**
   * The layout the build searched for this visitor's niche at this window (T-664, layout/niche.ts): every page of the
   * step, or undefined. Used only for a step that is one screen of its own, with no error summary and no hold line;
   * the plans still go through `checkPlan` here and the I5 gate at the surface. Absent: every screen is solved live.
   */
  readonly shipped?: (step: StepId, derived: Derived) => readonly ScreenPlan[] | undefined;
  /** The other layouts the build shipped for this visitor's class and window, nearest niche first, after `refused` (shipped-plans.ts `elites`). Absent: none. */
  readonly elites?: (step: StepId, derived: Derived, refused: readonly string[]) => readonly (readonly ScreenPlan[])[];
  /** The solver the pages come from: `solve`, or `solve` behind the plan cache (T-499, layout/cached-solve.ts). Absent: `solve`. */
  readonly solve?: Solver;
}

const fail = (errors: readonly SsError[]): ScreensResult => ({ ok: false, errors });
const failed = (detail: string): ScreensResult => fail([{ code: 'VALIDATION', detail, at: 'shell.screens' }]);

export function createScreens(d: ScreensDeps): ScreenSource {
  // The site's heading if it wrote one, else the engine's (the two never clash: the engine owns `field.error.*`).
  const summaryKey = (): CopyKey => (d.copy.entries.has(SUMMARY_KEYS.site as CopyKey) ? SUMMARY_KEYS.site : SUMMARY_KEYS.engine) as CopyKey;
  const specContext = (derived?: Derived): StepSpecContext => ({
    graph: d.graph,
    actions: d.contracts,
    ...(d.spec ? { copy: d.spec } : {}),
    hasCopy: (k: CopyKey) => d.copy.entries.has(k),
    ...(derived !== undefined && writesOwnScreen(derived) ? { writeScreens: true } : {}),
  });
  const stayAt = (derived: Derived) => stayOf(d.graph, derived, (k) => d.copy.entries.has(k));
  const stayPages = createStayPages({ ...d, specContext, summaryKey });
  /** The empty screen of a choose step: one page, solved and checked like any other (I1 to I8), with no layout the build searched. */
  function emptyPage(step: FlowStep, ctx: StepSpecContext, derived: Derived, hold?: HoldSpec): ScreensResult {
    const built = buildEmptySpec(step.id, ctx);
    if (!built.ok) return fail(built.errors);
    const given = { step: built.spec, derived, catalog: d.catalogView, viewportHeightPx: d.viewportHeightPx(), ...(hold ? { hold } : {}) };
    const solved = (d.solve ?? solve)(given);
    if (!solved.ok) return failed(`layout: ${solved.reason}`);
    const pages = solved.value.plans;
    const context = planContextFor(step, emptyFields(built.spec), d, pages);
    const errors = pages.flatMap((page) => {
      const r = checkPlan(page, d.validatePlan, context);
      return r.ok ? [] : r.errors;
    });
    if (errors.length > 0) return fail(errors);
    noteLayout(pages, given, solved.value);
    return { ok: true, pages };
  }
  const source: ScreenSource = async (step, derived, _state, opts = {}) => {
    const summary = opts.summary === true;
    const ctx = specContext(derived);
    if (step.kind === 'read' || step.kind === 'irreversible' || (step.kind === 'write' && !hasOwnScreen(step, ctx))) return failed(`no screen for a ${step.kind} step`);
    // A choice that came up empty (T-742, design-doc §18): the site's own screen with the nearest alternatives as one-tap choices.
    if (opts.empty === true && hasEmptyScreen(step, ctx)) return emptyPage(step, ctx, derived, opts.hold);
    // The lean room page: the list that holds, and the guest's questions under the held room (D-156).
    const stay = stayAt(derived);
    if (stay !== undefined && hasNoScreen(stay, step.id)) return failed(`${step.id} has no screen of its own on the room page`);
    if (stay !== undefined && (step.id === stay.choose.id || step.id === stay.collect.id)) {
      return stayPages(stay, step, derived, { summary, ...(opts.hold ? { hold: opts.hold } : {}), ...(opts.details ? { details: opts.details } : {}) });
    }
    const built = buildStepSpec(step.id, ctx);
    if (!built.ok) return fail(built.errors);
    const basis = step.kind === 'review' ? d.review?.(step.for) : undefined;
    const input = { derived, catalog: d.catalogView, viewportHeightPx: d.viewportHeightPx(), ...(opts.hold ? { hold: opts.hold } : {}) };
    // Lean asks the questions that lead into one read together, when the site wrote a heading for the run (D-156).
    const offer = built.spec.kind === 'review' || built.spec.kind === 'info' ? undefined : runOffer(step.id, ctx, derived);
    // A layout the build searched for this niche, when this is one plain screen (no run, no error summary, no hold line).
    const found = offer === undefined && !summary && !opts.hold ? (opts.layout ?? d.shipped?.(step.id, derived)) : undefined;
    const solved = found !== undefined ? undefined : solveRun(built.spec, offer, input, d.solve);
    if (solved !== undefined && !solved.ok) return failed(`layout: ${solved.reason}`);
    const plans = found ?? (solved?.ok === true ? solved.value.plans : []);
    const steps = offer === undefined || solved?.ok !== true ? [step.id] : offer.ids.slice(0, solved.count);
    // Every field the original steps asked for must be on the screen (I6): a merged screen answers for each of its steps.
    const names: string[] = [];
    for (const id of steps) {
      const original = originalFields(id, { graph: d.graph, actions: d.contracts, ...(basis ? { review: basis } : {}) });
      if (!original.ok) return fail(original.errors);
      names.push(...original.fields);
    }
    const pages = summary ? plans.map((p) => withSummary(p, summaryKey())) : plans;
    const ctxPlan = planContextFor(step, names, d, pages, basis);
    const errors: SsError[] = [];
    for (const page of pages) {
      const r = checkPlan(page, d.validatePlan, ctxPlan);
      if (!r.ok) errors.push(...r.errors);
    }
    if (errors.length > 0) return fail(errors);
    // The layout the solver chose, for "Why this screen" (a build-searched layout has no solve here, so no report).
    if (solved?.ok === true) noteLayout(pages, { ...input, step: solved.spec }, solved.value);
    return { ok: true, pages };
  };
  // How many steps the screen that starts at `first` really holds: what the solver kept on one page (never more than the offer).
  const heldBy = (derived: Derived) => (first: string): number => {
    const ctx = specContext(derived);
    const got = buildStepSpec(first, ctx);
    if (!got.ok || got.spec.kind === 'review' || got.spec.kind === 'info') return 1;
    const input = { derived, catalog: d.catalogView, viewportHeightPx: d.viewportHeightPx() };
    const solved = solveRun(got.spec, runOffer(first, ctx, derived), input, d.solve);
    return solved.ok ? solved.count : 1;
  };
  // The elite rung (T-236): each shipped layout goes through `source` (so `checkPlan` runs for this visitor) and is kept only when it was used as it is:
  // a step with a live-only screen (the room page, a run, a hold line) ignores `layout` and would hand back the very plan that was refused.
  const sameAs = (a: readonly ScreenPlan[], b: readonly ScreenPlan[]): boolean => a.length === b.length && a.every((p, i) => JSON.stringify(p) === JSON.stringify(b[i]));
  const offers: NonNullable<ScreenSource['offers']> = async (step, derived, state, refused) => {
    const out: (readonly ScreenPlan[])[] = [];
    for (const layout of d.elites?.(step.id, derived, refused) ?? []) {
      const r = await source(step, derived, state, { layout });
      if (r.ok && sameAs(r.pages, layout)) out.push(r.pages);
    }
    return out;
  };
  return Object.assign(source, d.elites === undefined ? {} : { offers }, d.teachBack === undefined ? {} : { teach: createTeachScreen(d, d.teachBack) }, {
    // Back lands on the first step of a merged screen or of the room page, so one Back leaves it whole (D-156).
    startOf: (id: string, derived: Derived) => {
      const stay = stayAt(derived);
      return (stay === undefined ? undefined : stayStart(stay, id)) ?? screenStart(id, specContext(derived), derived, heldBy(derived));
    },
    skips: (id: string, derived: Derived) => {
      const stay = stayAt(derived);
      return stay !== undefined && hasNoScreen(stay, id);
    },
    owns: (id: string, derived: Derived) => {
      const step = d.graph.steps.find((s) => s.id === id);
      return step !== undefined && hasOwnScreen(step, specContext(derived));
    },
    // The words the screen after `id` will ask for (T-535): the step spec records each key it emits through `hasCopy`; nothing is solved or checked here.
    nextKeys: (id: string, derived: Derived) => {
      const ctx = specContext(derived);
      const seen = new Set<CopyKey>();
      const record: StepSpecContext = { ...ctx, hasCopy: (k: CopyKey) => (seen.add(k), true) };
      let at = d.graph.steps.find((s) => s.id === id);
      for (let hops = 0; at !== undefined && hops < d.graph.steps.length; hops += 1) {
        const to = nextOf(at);
        at = d.graph.steps.find((s) => s.id === to);
        if (at !== undefined && at.kind !== 'read' && at.kind !== 'irreversible' && (at.kind !== 'write' || hasOwnScreen(at, ctx))) {
          buildStepSpec(at.id, record);
          break;
        }
      }
      return [...seen];
    },
    // "Step n of m" counts screens: a form, choice, details or review that starts its screen, and a write that has one.
    counted: (id: string, derived: Derived) => {
      const step = d.graph.steps.find((s) => s.id === id);
      if (step === undefined) return false;
      const shown = step.kind === 'collect' || step.kind === 'choose' || step.kind === 'info' || step.kind === 'review' || hasOwnScreen(step, specContext(derived));
      const stay = stayAt(derived);
      const start = (stay === undefined ? undefined : stayStart(stay, id)) ?? screenStart(id, specContext(derived), derived, heldBy(derived));
      return shown && !(stay !== undefined && hasNoScreen(stay, id)) && start === id;
    },
  });
}
