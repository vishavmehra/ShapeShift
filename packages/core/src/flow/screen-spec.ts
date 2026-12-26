// review, info and result steps to ReviewSpec and InfoSpec (G1 gave the solver these kinds). PURE;
// see spec-copy.ts. The groups, the text and their keys come from the site spec: the schemas know
// the data, not how a person reads it. What the original shows is checked here (I6, "simpler, never
// less") so a spec that says too little fails at build time, not on a visitor's screen.
import type { ButtonSpec, InfoSpec, ReviewSpec } from '../layout/spec';
import { pathOf } from '../types';
import type { CopyKey, FlowStep, PlanParams, ReviewGroup, StepId } from '../types';
import { originalFields } from './original-fields';
import { Collector, SPEC_KEYS, flow, opt, primaryOf } from './spec-copy';
import type { SpecCopy, StepSpecContext } from './spec-copy';

const isBinding = (s: string): boolean => s.startsWith('$');
const leaf = (path: string): string => path.slice(path.lastIndexOf('.') + 1);

/** The step a review group's Change control returns to; undefined for a group with no Change. */
export function changeOwner(copy: SpecCopy, reviewStep: StepId, groupId: string): StepId | undefined {
  const g = copy.review?.[reviewStep]?.find((x) => x.id === groupId);
  return g?.change === undefined ? undefined : g.step;
}

/** What every screen kind carries. */
export type Common = { readonly title: CopyKey; readonly titleParams?: PlanParams; readonly secondary?: readonly ButtonSpec[] };

export function buildReview(step: Extract<FlowStep, { kind: 'review' }>, common: Common, ctx: StepSpecContext, c: Collector): ReviewSpec | undefined {
  const source = ctx.copy?.review?.[step.id];
  if (!source || source.length === 0) return void c.bad(`${step.id} needs groups in the site spec`);
  const seen = new Set<string>();
  const groups: ReviewGroup[] = source.map((g) => {
    if (seen.has(g.id)) c.bad(`${step.id}: group id ${g.id} is used twice`);
    seen.add(g.id);
    if (g.lines.length === 0) c.bad(`${step.id}: group ${g.id} has no lines`);
    if (g.change !== undefined && g.step === undefined) c.bad(`${step.id}: group ${g.id} has a change control but no step`);
    const lines = g.lines.map((l) => ({ term: c.key(l.term), value: isBinding(l.value) ? l.value : c.key(l.value as CopyKey), ...opt('kind', l.kind) }));
    return { id: g.id, ...(g.label === undefined ? {} : { label: c.key(g.label) }), lines, ...(g.change === undefined ? {} : { change: { label: c.key(g.change), action: flow('change') } }) } as ReviewGroup;
  });
  const label = ctx.copy?.submit?.[step.id];
  if (!label) c.bad(`${step.id} has no submit label`);
  if (!label) return undefined;
  return {
    kind: 'review',
    step: step.id,
    ...common,
    groups,
    submit: { label: c.key(label), action: flow(step.for) },
    advance: { label: c.key(SPEC_KEYS.next), action: flow('next') },
  };
}

export function buildInfo(step: Extract<FlowStep, { kind: 'info' | 'result' }>, common: Common, ctx: StepSpecContext, c: Collector): InfoSpec | undefined {
  const source = ctx.copy?.info?.[step.id];
  if (!source || source.blocks.length === 0) return void c.bad(`${step.id} needs blocks in the site spec`);
  const blocks = source.blocks.map((b) => ({ text: isBinding(b.text) ? b.text : c.key(b.text as CopyKey), ...opt('params', b.params) }));
  const details = source.details;
  if (details !== undefined && details.fields.length === 0) c.bad(`${step.id}: details needs at least one field`);
  // I6 early: every field of the original is read, bound in a block's text or token, or listed under details.
  const shown = new Set([
    ...Object.values(common.titleParams ?? {}),
    ...source.blocks.flatMap((b) => [...Object.values(b.params ?? {}), ...(isBinding(b.text) ? [b.text] : [])]),
    ...(details?.fields ?? []).map(pathOf),
  ].map(leaf));
  const original = originalFields(step.id, ctx);
  if (!original.ok) original.errors.forEach((e) => c.bad(e.detail));
  else for (const f of original.fields) if (!shown.has(f)) c.bad(`${step.id}: ${f} is neither shown nor under details`);
  if (details) {
    c.key(details.text);
    // D-98: the label of a named detail is a copy key too, so it is checked against the table with the rest.
    for (const d of details.fields) if (typeof d !== 'string') c.key(d.term);
  }
  // A result is terminal: nothing to continue to.
  const submit = step.kind === 'info' ? primaryOf(step, ctx, c) : undefined;
  return {
    kind: 'info',
    step: step.id,
    ...common,
    blocks,
    ...opt('details', details),
    ...opt('submit', submit),
  };
}
