// FlowStore: the single writer of flow state (architecture.md §5.2). It stamps events, asks the
// reducer to accept or drop them, appends only the accepted ones, and enters the follow-up step
// the reducer asks for (`goto`). The log it keeps is exactly what `replay` needs (PR-02).
// The store itself has no model and no I/O; the clock and id source are injected.
import { FLOW_EVENTS_MAX } from '../config/thresholds';
import type { FlowEvent, FlowGraph, Uuid } from '../types';
import type { FlowEventInput } from './guards';
import { apply } from './reducer';
import type { Rejection } from './reducer';
import { indexGraph, initialState } from './state';
import type { FlowState } from './state';

export interface FlowStoreDeps {
  /** Milliseconds clock; default `Date.now`. */
  readonly now?: () => number;
  /** Id source; default `crypto.randomUUID`. */
  readonly uuid?: () => string;
}

export type DispatchResult =
  | { readonly ok: true; readonly event: FlowEvent }
  | { readonly ok: false; readonly reason: Rejection };

export type FlowListener = (state: FlowState, event: FlowEvent) => void;

export interface FlowStore {
  readonly graph: FlowGraph;
  state(): FlowState;
  /** The accepted events, oldest first. Safe to persist: they never hold personal values. */
  events(): readonly FlowEvent[];
  /** Counts accepted events. A renderer commits a screen only if this is unchanged (screen transaction). */
  version(): number;
  dispatch(input: FlowEventInput): DispatchResult;
  subscribe(listener: FlowListener): () => void;
}

/** Past the cap only events that finish work already begun are accepted, so an unknown outcome can still be reconciled. */
const finishes = (s: FlowState, type: FlowEvent['type']): boolean =>
  type === 'ReceiptReceived' || type === 'ReconcileResult' || (type === 'ActionRequested' && s.phase === 'reconciling');

function build(graph: FlowGraph, deps: FlowStoreDeps, restored: readonly FlowEvent[]): FlowStore {
  const clock = deps.now ?? Date.now;
  // VERIFY IN BROWSER: crypto.randomUUID exists only in secure contexts (https, localhost).
  const uuid = deps.uuid ?? ((): string => crypto.randomUUID());
  const start = clock() - (restored.at(-1)?.t ?? 0);
  const log: FlowEvent[] = [...restored];
  let state = restored.reduce((s, e) => apply(graph, s, e).state, initialState(graph));
  let version = log.length;
  const listeners = new Set<FlowListener>();

  function commit(event: FlowEvent, next: FlowState): void {
    state = next;
    log.push(event);
    version += 1;
    for (const l of [...listeners]) l(state, event);
  }

  function dispatch(input: FlowEventInput, followUp = false): DispatchResult {
    if (!followUp && log.length >= FLOW_EVENTS_MAX && !finishes(state, input.type)) return { ok: false, reason: 'cap' };
    const t = Math.max(0, clock() - start);
    const stamped = { ...input, id: uuid() as Uuid, t, ...(input.type === 'StepEntered' ? { at: t } : {}) } as FlowEvent;
    const applied = apply(graph, state, stamped);
    if (applied.rejected) return { ok: false, reason: applied.rejected };
    commit(stamped, applied.state);
    // The reducer asks for the next step after a finished action or an unknown outcome.
    if (state.goto !== null && state.inflight === null) dispatch({ type: 'StepEntered', stepId: state.goto }, true);
    return { ok: true, event: stamped };
  }

  return {
    graph,
    state: () => state,
    events: () => log,
    version: () => version,
    dispatch: (input) => dispatch(input),
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

/** A new session: the log opens with `StepEntered(first step)` (flow.md §11.1). */
export function createFlowStore(graph: FlowGraph, deps: FlowStoreDeps = {}): FlowStore {
  const store = build(graph, deps, []);
  store.dispatch({ type: 'StepEntered', stepId: indexGraph(graph).first });
  return store;
}

/**
 * Rebuild a session from a persisted log (tab restore, flow.md F-08). Returns null if any event is
 * not accepted by the reducer, because a log the reducer rejects was damaged or tampered with.
 * The vault is not restored: collect guards then ask for personal values again.
 */
export function restoreFlowStore(graph: FlowGraph, events: readonly unknown[], deps: FlowStoreDeps = {}): FlowStore | null {
  // Finishing events may pass the cap, but each needs a started action, so never more than double it.
  if (events.length > 2 * FLOW_EVENTS_MAX) return null;
  let s = initialState(graph);
  const accepted: FlowEvent[] = [];
  for (const e of events) {
    const r = apply(graph, s, e);
    if (r.rejected) return null;
    s = r.state;
    accepted.push(e as FlowEvent);
  }
  return build(graph, deps, accepted);
}
