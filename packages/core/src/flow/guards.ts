// Guards: what the visitor may do now. They are dry runs of the reducer, so a guard and the rule
// that finally accepts or drops the event can never disagree. Pure, no model (R2).
import type { ActionName, FlowEvent, FlowGraph, JsonValue, StepId, Uuid } from '../types';
import { isVaultRef } from './event-shape';
import { apply } from './reducer';
import type { Rejection } from './reducer';
import { RECONCILE, indexGraph } from './state';
import type { FlowState } from './state';

/** An event before the store stamps `id` and `t` (and `at`, for StepEntered). */
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type FlowEventInput = DistributiveOmit<FlowEvent, 'id' | 't' | 'at'>;

/** What the environment knows that a replayed log cannot: is the personal value still in the vault? */
export interface GuardContext {
  readonly hasVault?: (key: string) => boolean;
}

const PROBE = { id: 'probe' as Uuid, t: 0 };

/** Why the reducer would drop this event now, or null if it would accept it. */
export function why(graph: FlowGraph, state: FlowState, input: FlowEventInput): Rejection | null {
  const event = { ...PROBE, ...(input.type === 'StepEntered' ? { at: 0 } : {}), ...input };
  return apply(graph, state, event).rejected ?? null;
}

/** The next step if the visitor may move forward now (fields answered, vault values present). */
export function canAdvance(graph: FlowGraph, state: FlowState, ctx: GuardContext = {}): StepId | null {
  const ix = indexGraph(graph);
  const step = ix.byId.get(state.step);
  if (!step || !('next' in step)) return null;
  if (step.kind === 'collect' && ctx.hasVault && step.fields.some((f) => 'vault' in f && !ctx.hasVault?.(f.name))) return null;
  const to = state.returnTo ?? step.next; // after Change the way on is back to review (D-75)
  return why(graph, state, { type: 'StepEntered', stepId: to }) === null ? to : null;
}

/**
 * `$flow.change` (D-75): the step a review group or step argument names, if the visitor may change
 * it now. The group's id is the id of the step that owns it. Null from any screen but review, for a
 * step with nothing to answer, and while an outcome is unknown.
 */
export function changeTarget(graph: FlowGraph, state: FlowState, arg: string): StepId | null {
  const ix = indexGraph(graph);
  const kind = ix.byId.get(arg)?.kind;
  if (ix.byId.get(state.step)?.kind !== 'review' || (kind !== 'collect' && kind !== 'choose')) return null;
  return why(graph, state, { type: 'StepEntered', stepId: arg }) === null ? arg : null;
}

/**
 * The interactive step "back" returns to, or null. `screenStart` maps a step to the first step of the screen that
 * shows it (a run of collect steps on one screen, or the lean room page, D-156): Back then leaves that screen whole,
 * and a step of the screen the visitor is on is never where Back lands.
 */
export function previousStep(graph: FlowGraph, state: FlowState, screenStart?: (id: StepId) => StepId): StepId | null {
  const ix = indexGraph(graph);
  const here = screenStart?.(state.step) ?? state.step;
  for (let i = state.trail.length - 1; i >= 0; i--) {
    const id = state.trail[i] ?? '';
    const kind = ix.byId.get(id)?.kind;
    const interactive = kind === 'collect' || kind === 'choose' || kind === 'info' || kind === 'review';
    if (!interactive || why(graph, state, { type: 'StepEntered', stepId: id }) !== null) continue;
    const start = screenStart?.(id) ?? id;
    if (start === here && here !== state.step) continue; // still the screen the visitor is on
    return start !== id && why(graph, state, { type: 'StepEntered', stepId: start }) === null ? start : id;
  }
  return null;
}

/** Where an alternative leads (`alternativeRoute`). */
export interface AlternativeRoute {
  /** Steps to enter after the event, in order: on from the step that asks the field, up to the first step that is not a question. */
  readonly steps: readonly StepId[];
  /** The last of them is a read that runs by itself on entry: the visitor goes straight to the new answer, with no screen between. */
  readonly runs: boolean;
}

/**
 * `$flow.alternative` (T-742, design-doc §18): the visitor took one of the nearest alternatives of an empty choice. The flow
 * goes back to the step that asks `field` with the new answer; then, with every other answer kept, on through the questions
 * to the read that came up empty, which runs again. Null while the reducer would refuse the event. A dry run of the reducer
 * the whole way, so the route and the rule that finally accepts each step cannot disagree.
 */
export function alternativeRoute(graph: FlowGraph, state: FlowState, field: string, value: string | number | boolean, ctx: GuardContext = {}): AlternativeRoute | null {
  const first = apply(graph, state, { ...PROBE, type: 'AlternativeChosen', field, value, via: 'touch' });
  if (first.rejected) return null;
  const ix = indexGraph(graph);
  const steps: StepId[] = [];
  let at = first.state;
  for (let i = 0; i < graph.steps.length; i++) {
    const to = canAdvance(graph, at, ctx);
    if (to === null) break;
    const entered = apply(graph, at, { ...PROBE, type: 'StepEntered', stepId: to, at: 0 });
    if (entered.rejected) break;
    steps.push(to);
    at = entered.state;
    if (ix.byId.get(to)?.kind !== 'collect') break;
  }
  return { steps, runs: autoRun(graph, at) !== null };
}

/** May `action` be requested now? Never true for an action whose outcome is unknown (R3). */
export const canRequest = (graph: FlowGraph, state: FlowState, action: ActionName): boolean =>
  why(graph, state, { type: 'ActionRequested', action, idemKey: 'probe' }) === null;

/**
 * The undo to run before `action` (D-91): when the write still stands, the port releases it inside
 * the new write's one dialog and then makes the new one. Null if `action` needs nothing first.
 */
export function undoFirst(graph: FlowGraph, state: FlowState, action: ActionName): ActionName | null {
  const step = indexGraph(graph).byId.get(state.step);
  if (step?.kind !== 'write' || step.action !== action || step.undo === undefined) return null;
  return why(graph, state, { type: 'ActionRequested', action, idemKey: 'probe' }) === 'undo_first' ? step.undo : null;
}

/** A read step runs by itself on entry: the action the runner should request, or null. */
export function autoRun(graph: FlowGraph, state: FlowState): ActionName | null {
  const step = indexGraph(graph).byId.get(state.step);
  return step?.kind === 'read' && state.phase === 'collecting' && canRequest(graph, state, step.action) ? step.action : null;
}

/** The read action to run while reconciling, or null. */
export function reconcileAction(graph: FlowGraph, state: FlowState): ActionName | null {
  if (state.step !== RECONCILE || state.phase !== 'reconciling' || state.inflight) return null;
  const step = indexGraph(graph).byId.get(state.resume ?? '');
  return step?.kind === 'irreversible' ? step.reconcile_with : null;
}

export type ArgsResult =
  | { readonly ok: true; readonly args: Readonly<Record<string, JsonValue>> }
  | { readonly ok: false; readonly missing: readonly string[] };

/**
 * Fill an action's input args. For each input property: a collected field mapped to this action
 * and arg, else an answer with the same name, else `lookup(name)` (the DataStore: for example the
 * `holdId` that `hold_room` returned). Personal values are never args: vault pointers are skipped
 * (they reach actions only as sly_data, R6). `inputs` come from the action contract.
 */
export function buildArgs(
  graph: FlowGraph,
  state: FlowState,
  action: ActionName,
  inputs: readonly string[],
  lookup: (name: string) => JsonValue | undefined,
): ArgsResult {
  const mapped = new Map<string, string>();
  for (const s of graph.steps) {
    if (s.kind !== 'collect') continue;
    for (const f of s.fields) if (!('vault' in f) && f.action === action) mapped.set(f.arg, f.name);
  }
  const args: Record<string, JsonValue> = {};
  const missing: string[] = [];
  for (const p of inputs) {
    const a = state.answers[mapped.get(p) ?? p];
    const v = a !== undefined && !isVaultRef(a) ? (a as JsonValue) : lookup(p);
    if (v === undefined) missing.push(p);
    else args[p] = v;
  }
  return missing.length > 0 ? { ok: false, missing } : { ok: true, args };
}
