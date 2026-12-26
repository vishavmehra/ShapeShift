// The lean room page's two screens, solved and checked (D-156, flow/stay.ts): before the hold, the list whose one
// button holds the chosen room; after it, the held room's details above the guest's fields under the same heading.
// No model anywhere (R2). Every plan goes through the same `checkPlan` as any other screen; the only thing that
// differs is the context it is checked in: the list page belongs to the step that leads into the hold (I3 is not
// loosened), and the held page answers for the fields of both steps it shows (I6).
import { checkPlan } from '../compile/check-plan';
import { originalFields } from '../flow/original-fields';
import type { Stay } from '../flow/stay';
import { staySpecs } from '../flow/stay-screen';
import type { StepSpecContext } from '../flow/step-spec';
import { composeHeld } from '../layout/compose';
import { solve } from '../layout/solver';
import type { HoldSpec } from '../layout/spec';
import type { CopyKey, Derived, FlowStep, ScreenPlan, SsError } from '../types';
import { withSummary } from './errors';
import { planContextFor } from './plan-context';
import { noteLayout } from './plan-layout';
import type { StayDetails } from './room-details';
import type { ScreensDeps } from './screens';
import type { ScreensResult } from './surface';

type Basis = ScreensDeps & { readonly specContext: () => StepSpecContext; readonly summaryKey: () => CopyKey };

const fail = (errors: readonly SsError[]): ScreensResult => ({ ok: false, errors });
const failed = (detail: string): ScreensResult => fail([{ code: 'VALIDATION', detail, at: 'shell.stay-pages' }]);

export function createStayPages(d: Basis) {
  return async function stayPages(
    stay: Stay,
    step: FlowStep,
    derived: Derived,
    opts: { readonly summary: boolean; readonly hold?: HoldSpec; readonly details?: StayDetails },
  ): Promise<ScreensResult> {
    const ctx = d.specContext();
    // The list's per-room "More about this room" needs each room's facts before the page is built (reads only, bounded).
    if (step.id === stay.choose.id && d.spec?.choices?.[stay.choose.field]?.details !== undefined) await opts.details?.(stay);
    const specs = staySpecs(stay, ctx);
    if (!specs.ok) return fail(specs.errors);
    const base = { derived, catalog: d.catalogView, viewportHeightPx: d.viewportHeightPx() };
    const listed = step.id === stay.choose.id;
    const given = { ...base, step: listed ? specs.hold : specs.held, ...(opts.hold ? { hold: opts.hold } : {}) };
    const solver = d.solve ?? solve;
    const form = solver(given);
    if (!form.ok) return failed(`layout: ${form.reason}`);
    let page: ScreenPlan | undefined = form.value.plans[0];
    if (form.value.plans.length !== 1 || page === undefined) return failed(`${step.id}: the room page is one page`);
    // The names every step on the screen asked for, so the page answers for all of them (I6).
    const owners = listed ? [stay.choose.id] : [stay.collect.id, stay.info.id];
    if (!listed) {
      const info = solver({ ...base, step: specs.details });
      if (!info.ok) return failed(`layout: ${info.reason}`);
      const told = info.value.plans[0];
      if (info.value.plans.length !== 1 || told === undefined) return failed(`${stay.info.id}: the details are one page`);
      page = composeHeld(page, told);
    }
    const names: string[] = [];
    for (const id of owners) {
      const original = originalFields(id, { graph: d.graph, actions: d.contracts });
      if (!original.ok) return fail(original.errors);
      names.push(...original.fields);
    }
    const pages = [opts.summary ? withSummary(page, d.summaryKey()) : page];
    const plan = planContextFor(step, names, d, pages, undefined, listed ? stay.write : undefined);
    const errors: SsError[] = [];
    for (const p of pages) {
      const r = checkPlan(p, d.validatePlan, plan);
      if (!r.ok) errors.push(...r.errors);
    }
    if (errors.length > 0) return fail(errors);
    noteLayout(pages, given, form.value); // the room page is explained by the solve of its form half; the details composed above it are a second solve that is not reported
    return { ok: true, pages };
  };
}
