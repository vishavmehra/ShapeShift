// What each screen of a mode is made of, as pure data (D-156). The shell (shell/screens.ts) and the build-time search
// (packages/cli/src/search) must lay out the SAME screens, or a searched layout is not one the visitor would see. This is
// the one list of them: for every step that has a screen, the spec(s) the solver lays out and how they are put together.
//   single     one step, one spec:                 solve(spec)
//   run        lean and large-simple ask the questions that lead into one read together (runOffer, D-156):
//              solveRun(spec, offer, input), which keeps as many of `offer.ids` as the layout allows
//   stay-list  the lean room page before the hold:  solve(spec), whose one button holds the room (flow/stay.ts)
//   stay-held  the same page after it:             composeHeld(solve(spec), solve(details)) (layout/compose.ts)
// A step with no screen of its own for the mode (a read, the info step and the reads inside the lean room page, a write
// that has no own screen) is not listed. PURE: no copy table beyond `hasCopy`, no model, no DOM.
import type { InfoSpec, ScreenSpec, StepSpec } from '../layout/spec';
import type { Derived, FlowGraph, SsError, StepId } from '../types';
import { runOffer, type RunOffer } from './run-screen';
import { hasNoScreen, stayOf, type Stay } from './stay';
import { staySpecs } from './stay-screen';
import { buildStepSpec, hasOwnScreen, type StepSpecContext } from './step-spec';
import { writesOwnScreen } from './write-screen';

export type ModeScreen =
  | { readonly kind: 'single'; readonly step: StepId; readonly steps: readonly [StepId]; readonly spec: ScreenSpec }
  | { readonly kind: 'run'; readonly step: StepId; readonly steps: readonly StepId[]; readonly spec: ScreenSpec; readonly offer: RunOffer }
  | { readonly kind: 'stay-list'; readonly step: StepId; readonly steps: readonly [StepId]; readonly spec: StepSpec; readonly stay: Stay }
  | { readonly kind: 'stay-held'; readonly step: StepId; readonly steps: readonly [StepId, StepId]; readonly spec: StepSpec; readonly details: InfoSpec; readonly stay: Stay };

export type ModeScreens =
  | { readonly ok: true; readonly screens: readonly ModeScreen[] }
  | { readonly ok: false; readonly errors: readonly SsError[] };

/** `ctx` without `writeScreens`: whether a write has a screen of its own is a fact about the mode, so it is worked out here. */
export function modeScreens(ctx: Omit<StepSpecContext, 'writeScreens'>, derived: Derived): ModeScreens {
  const withMode: StepSpecContext = { ...ctx, ...(writesOwnScreen(derived) ? { writeScreens: true } : {}) };
  const graph: FlowGraph = ctx.graph;
  const stay = stayOf(graph, derived, ctx.hasCopy);
  const specs = stay === undefined ? undefined : staySpecs(stay, withMode);
  if (specs !== undefined && !specs.ok) return { ok: false, errors: specs.errors };
  const screens: ModeScreen[] = [];
  for (const step of graph.steps) {
    if (step.kind === 'read' || step.kind === 'irreversible' || (step.kind === 'write' && !hasOwnScreen(step, withMode))) continue;
    if (stay !== undefined && hasNoScreen(stay, step.id)) continue;
    if (stay !== undefined && specs?.ok === true) {
      if (step.id === stay.choose.id) { screens.push({ kind: 'stay-list', step: step.id, steps: [step.id], spec: specs.hold, stay }); continue; }
      if (step.id === stay.collect.id) { screens.push({ kind: 'stay-held', step: step.id, steps: [stay.collect.id, stay.info.id], spec: specs.held, details: specs.details, stay }); continue; }
    }
    const built = buildStepSpec(step.id, withMode);
    if (!built.ok) return { ok: false, errors: built.errors };
    const offer = built.spec.kind === 'review' || built.spec.kind === 'info' ? undefined : runOffer(step.id, withMode, derived);
    screens.push(offer === undefined ? { kind: 'single', step: step.id, steps: [step.id], spec: built.spec } : { kind: 'run', step: step.id, steps: offer.ids, spec: built.spec, offer });
  }
  return { ok: true, screens };
}
