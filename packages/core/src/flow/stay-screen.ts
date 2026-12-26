// The two specs of the lean room page (see stay.ts). PURE; every key still comes from the step, the site spec or the
// engine's generic keys, and is checked against the copy tables by buildStepSpec, so nothing here writes text (I4).
//   before the hold: the choose step's list under the page's heading, its one button the hold (the label and action
//                    the info step's own button has: `action.hold.label`, bound to the write);
//   after the hold:  the collect step's fields under the same heading, and the info step's spec to put above them.
import type { InfoSpec, StepSpec } from '../layout/spec';
import type { SsError } from '../types';
import type { Stay } from './stay';
import { buildStepSpec, type StepSpecContext } from './step-spec';

export type StaySpecs =
  | { readonly ok: true; readonly hold: StepSpec; readonly held: StepSpec; readonly details: InfoSpec }
  | { readonly ok: false; readonly errors: readonly SsError[] };

const bad = (detail: string): StaySpecs => ({ ok: false, errors: [{ code: 'VALIDATION', detail, at: 'flow.stay-screen' }] });

/** The same fields, buttons and Back as the step's own spec, under the page's heading (it has no tokens, so `titleParams` stay behind). */
function retitled(spec: StepSpec, title: StepSpec['title']): StepSpec {
  return {
    step: spec.step,
    title,
    ...(spec.secondary === undefined ? {} : { secondary: spec.secondary }),
    fields: spec.fields,
    submit: spec.submit,
    advance: spec.advance,
  };
}

export function staySpecs(stay: Stay, ctx: StepSpecContext): StaySpecs {
  const choose = buildStepSpec(stay.choose.id, ctx);
  const info = buildStepSpec(stay.info.id, ctx);
  const collect = buildStepSpec(stay.collect.id, ctx);
  for (const r of [choose, info, collect]) if (!r.ok) return { ok: false, errors: r.errors };
  if (!choose.ok || !info.ok || !collect.ok) return bad('unreachable');
  const [c, i, g] = [choose.spec, info.spec, collect.spec];
  if (c.kind === 'review' || c.kind === 'info' || g.kind === 'review' || g.kind === 'info') return bad(`${stay.choose.id}: not a form`);
  if (i.kind !== 'info' || i.submit === undefined) return bad(`${stay.info.id}: needs a button that holds`);
  return { ok: true, hold: { ...retitled(c, stay.title), submit: i.submit }, held: retitled(g, stay.title), details: i };
}
