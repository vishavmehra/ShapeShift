// The teach-back screen, built and checked like any other (flow.md S-12c): the plan from flow/teachback-plan.ts,
// judged by checkPlan (I1 to I8) in the review's own context plus the stand-in action for the answer. A plan
// that does not pass is no screen. Words are copy keys of the site (never a model's); nothing here calls one (R2).
import { checkPlan } from '../compile/check-plan';
import type { TeachBackSpec } from '../flow/teachback';
import { teachBackContext, teachBackPlan } from '../flow/teachback-plan';
import type { SsError } from '../types';
import { planContextFor } from './plan-context';
import type { ScreensDeps } from './screens';
import type { ScreenSource } from './surface';

const refused = (detail: string): readonly SsError[] => [{ code: 'VALIDATION', detail, at: 'shell.teachback-screen' }];

export function createTeachScreen(d: ScreensDeps, spec: TeachBackSpec): NonNullable<ScreenSource['teach']> {
  return (round, expected, derived) => {
    const review = d.graph.steps.find((s) => s.id === spec.step);
    if (review === undefined) return { ok: false, errors: refused(`teach-back step ${spec.step}: no such step`) };
    const plan = teachBackPlan(spec, round, expected, derived.classId, d.catalogView.version);
    const checked = checkPlan(plan, d.validatePlan, teachBackContext(spec, planContextFor(review, [], d, undefined)));
    return checked.ok ? { ok: true, pages: [checked.value] } : { ok: false, errors: checked.errors };
  };
}
