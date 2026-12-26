// The teach-back screen as a ScreenPlan (catalog components and copy keys only, so I1 to I8 judge it
// like any other screen) and the checking context for it. The question is one stepper; it answers a
// field that is not in the flow, so `teachBackContext` gives I2 a stand-in action for it.
import type { PlanContext } from '../compile/check-plan';
import { D34_ROUTE } from '../compile/invariants/commitment';
import type { ActionContract, BindingPath, ClassId, CopyKey, ScreenNode, ScreenPlan, StepId } from '../types';
import { TEACHBACK_FIELD } from './teachback';
import type { Round, TeachBackSpec } from './teachback';

/** The step id its plans carry (`data-ss-step`), so the shell can tell the screen apart. */
export const TEACHBACK_STEP = 'teachback' as StepId;
/** The stand-in action I2 checks the answer stepper against. It is never run. */
export const TEACHBACK_ACTION = 'teachback_answer';

const key = (k: string): CopyKey => k as CopyKey;
const flow = (name: string): BindingPath => `$flow.${name}` as BindingPath;

/** The plan for one round. `expected` only picks the singular or plural copy; it is not in the plan. */
export function teachBackPlan(spec: TeachBackSpec, round: Round, expected: number, classId: ClassId, catalog: string): ScreenPlan {
  const one = expected === 1;
  const fact = (k: CopyKey): ScreenNode => ({ c: 'ss-text-block', text: k, params: { N1: spec.fact } });
  const ask: ScreenNode = { c: 'ss-stepper', label: spec.ask, bind: { field: TEACHBACK_FIELD }, min: spec.min, max: spec.max, required: true };
  const go: ScreenNode = { c: 'ss-button', label: key('action.continue.label'), variant: 'primary', bind: { action: flow('continue') } };
  const nodes: ScreenNode[] = [
    { c: 'ss-heading', level: 1, text: spec.ask },
    ...(round === 'again' ? [fact(one ? spec.againOne : spec.again)] : []),
    ...(round === 'explain' ? [fact(one ? spec.explainOne : spec.explain)] : []),
    ...(round === 'explain' ? [] : [ask]),
    go,
  ];
  return { v: 2, catalog, step: TEACHBACK_STEP, class: classId, nodes, moreDetails: [], source: 'live' };
}

/**
 * What `checkPlan` needs for a teach-back plan, from the context of the step it follows (`base`: the site's
 * actions, catalog and copy, so the fact's data path resolves in a real output schema). The answer stepper fills a
 * whole-number argument of a stand-in action, and the screen belongs to a synthetic collect step, not the review.
 */
export function teachBackContext(spec: TeachBackSpec, base: PlanContext): PlanContext {
  const contract: ActionContract = {
    name: TEACHBACK_ACTION,
    description: 'The teach-back answer (stand-in for the check).',
    effect: 'read',
    inputSchema: { type: 'object', properties: { answer: { type: 'integer', minimum: spec.min, maximum: spec.max } } },
  };
  return {
    catalog: base.catalog,
    bindings: {
      ...base.bindings,
      actions: new Map([...base.bindings.actions, [TEACHBACK_ACTION, contract]]),
      targets: new Map([...base.bindings.targets, [TEACHBACK_FIELD, { action: TEACHBACK_ACTION, arg: 'answer' }]]),
    },
    commitment: { step: { id: TEACHBACK_STEP, kind: 'collect', fields: [], next: spec.step }, routeOf: D34_ROUTE },
    copy: base.copy,
    originalFields: [],
  };
}
