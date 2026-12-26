// FlowStep to layout ScreenSpec adapter (architecture §4.2: flow may feed layout). PURE.
// collect and choose give a form StepSpec; review a ReviewSpec; info and result an InfoSpec. Every
// copy key comes from the step, the site spec or the engine's generic keys, and is checked against
// the copy tables, so the adapter never writes text (I4). The reference viewport (D-50) is the
// solver's input, not the spec's: the caller passes it.
import type { ScreenSpec } from '../layout/spec';
import type { ButtonSpec } from '../layout/spec';
import type { FlowStep } from '../types';
import type { StepId } from '../types';
import { buildFields } from './form-spec';
import { buildInfo, buildReview, type Common } from './screen-spec';
import { Collector, SPEC_KEYS, flow, opt, primaryOf } from './spec-copy';
import type { StepSpecContext, StepSpecResult } from './spec-copy';

export { FLOW_INTENTS, ID_FIELD, SPEC_KEYS } from './spec-copy';
export type { ChoiceCopy, InfoCopy, ReviewGroupCopy, SpecCopy, StepSpecContext, StepSpecResult } from './spec-copy';

/** Back on every screen but the first and a terminal result; Cancel where the site spec labels it. */
export function secondaryOf(step: FlowStep, ctx: StepSpecContext, c: Collector): readonly ButtonSpec[] {
  const out: ButtonSpec[] = [];
  if (step.id !== ctx.graph.steps[0]?.id && step.kind !== 'result') out.push({ label: c.key(SPEC_KEYS.back), action: flow('back') });
  const cancel = ctx.copy?.cancel?.[step.id];
  if (cancel) out.push({ label: c.key(cancel), action: flow('cancel') });
  return out;
}

/** A write step has a screen when the mode asks for one and the site titled it (one-step: "Hold this room?" is asked alone). */
export const hasOwnScreen = (step: FlowStep, ctx: StepSpecContext): boolean =>
  step.kind === 'write' && ctx.writeScreens === true && step.title_key !== undefined;

/** The question a write's own screen asks: nothing to fill in, one button that IS the action (bound, labelled by the site, I7). */
function buildWrite(step: Extract<FlowStep, { kind: 'write' }>, common: Common, ctx: StepSpecContext, c: Collector): ScreenSpec | undefined {
  // The label sits on the step that led into the write (`submit[room_details]`) unless the site names the write's own.
  const lead = ctx.graph.steps.find((s) => 'next' in s && s.next === step.id);
  const label = ctx.copy?.submit?.[step.id] ?? (lead === undefined ? undefined : ctx.copy?.submit?.[lead.id]);
  if (label === undefined) return void c.bad(`${step.id} needs a submit label, bound to ${step.action}`);
  return {
    step: step.id,
    ...common,
    fields: [],
    submit: { label: c.key(label), action: flow(step.action) },
    advance: { label: c.key(SPEC_KEYS.next), action: flow('next') },
  };
}

/** The spec for one step that has a screen of its own. Other kinds run without one. */
export function buildStepSpec(stepId: StepId, ctx: StepSpecContext): StepSpecResult {
  const c = new Collector();
  const step = ctx.graph.steps.find((s) => s.id === stepId);
  if (!step) c.bad(`unknown step ${stepId}`);
  else if (step.kind === 'read' || step.kind === 'irreversible' || (step.kind === 'write' && !hasOwnScreen(step, ctx))) c.bad(`${stepId} (${step.kind}) has no form screen`);
  if (!step || step.kind === 'read' || step.kind === 'irreversible' || (step.kind === 'write' && !hasOwnScreen(step, ctx))) return { ok: false, errors: c.errors };

  const title = c.key(step.title_key);
  if (!title) c.bad(`${stepId} has no title_key`);
  const titleParams = ctx.copy?.titleParams?.[stepId];
  const secondary = secondaryOf(step, ctx, c);
  const common = title ? { title, ...opt('titleParams', titleParams), ...(secondary.length > 0 ? { secondary } : {}) } : undefined;

  let spec: ScreenSpec | undefined;
  if (common) {
    if (step.kind === 'collect' || step.kind === 'choose') {
      const fields = buildFields(step, title, ctx, c);
      const submit = primaryOf(step, ctx, c);
      spec = submit && { step: stepId, ...common, fields, submit, advance: { label: c.key(SPEC_KEYS.next), action: flow('next') } };
    } else if (step.kind === 'write') spec = buildWrite(step, common, ctx, c);
    else if (step.kind === 'review') spec = buildReview(step, common, ctx, c);
    else spec = buildInfo(step, common, ctx, c);
  }

  if (ctx.hasCopy) for (const k of new Set(c.keys)) if (!ctx.hasCopy(k)) c.bad(`${k} is not in the copy table`);
  return c.errors.length > 0 || !spec ? { ok: false, errors: c.errors } : { ok: true, spec };
}
