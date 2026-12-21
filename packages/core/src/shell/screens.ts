// FlowStep to checked plans for every step that has a screen (collect, choose, info, review,
// result): step-spec, solve, checkPlan per page. No model anywhere (R2). A step with no screen of
// its own (read, write, irreversible) is never asked for one.
import { checkPlan } from '../compile/check-plan';
import type { ReviewContext } from '../compile/invariants/complete-review';
import type { ValidateFn } from '../compile/validate';
import { originalFields } from '../flow/original-fields';
import { buildStepSpec, type SpecCopy } from '../flow/step-spec';
import type { CatalogView } from '../layout/spec';
import { solve } from '../layout/solver';
import type { ActionName, CopyKey, SsError } from '../types';
import { SUMMARY_KEYS, withSummary } from './errors';
import { planContextFor, type PlanBasis } from './plan-context';
import type { ScreenSource, ScreensResult } from './surface';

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
}

const fail = (errors: readonly SsError[]): ScreensResult => ({ ok: false, errors });
const failed = (detail: string): ScreensResult => fail([{ code: 'VALIDATION', detail, at: 'shell.screens' }]);

export function createScreens(d: ScreensDeps): ScreenSource {
  // The site's heading if it wrote one, else the engine's (the two never clash: the engine owns `field.error.*`).
  const summaryKey = (): CopyKey => (d.copy.entries.has(SUMMARY_KEYS.site as CopyKey) ? SUMMARY_KEYS.site : SUMMARY_KEYS.engine) as CopyKey;
  return async (step, derived, _state, summary = false) => {
    if (step.kind === 'read' || step.kind === 'write' || step.kind === 'irreversible') return failed(`no screen for a ${step.kind} step`);
    const built = buildStepSpec(step.id, {
      graph: d.graph,
      actions: d.contracts,
      ...(d.spec ? { copy: d.spec } : {}),
      hasCopy: (k: CopyKey) => d.copy.entries.has(k),
    });
    if (!built.ok) return fail(built.errors);
    const basis = step.kind === 'review' ? d.review?.(step.for) : undefined;
    const original = originalFields(step.id, { graph: d.graph, actions: d.contracts, ...(basis ? { review: basis } : {}) });
    if (!original.ok) return fail(original.errors);
    const solved = solve({ step: built.spec, derived, catalog: d.catalogView, viewportHeightPx: d.viewportHeightPx() });
    if (!solved.ok) return failed(`layout: ${solved.reason}`);
    const pages = summary ? solved.value.plans.map((p) => withSummary(p, summaryKey())) : solved.value.plans;
    const ctx = planContextFor(step, original.fields, d, pages, basis);
    const errors: SsError[] = [];
    for (const page of pages) {
      const r = checkPlan(page, d.validatePlan, ctx);
      if (!r.ok) errors.push(...r.errors);
    }
    return errors.length > 0 ? fail(errors) : { ok: true, pages };
  };
}
