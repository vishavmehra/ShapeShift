// What the debug panel may say about a FlowState (T-696): where the flow is, never what the visitor answered. FlowState holds the answers (plain ones
// and `{ $vault }` pointers) and the receipts' details; none of that is copied here. What is kept is names and codes the FlowGraph and the reducer define
// (step ids, the phase, action names, field NAMES) and counters. The preset is left out too: it names the visitor's chosen look, which is profile (R6).
// Pure and total: it reads one FlowState and returns plain strings and numbers.
import type { FlowState } from '../flow/state';

export interface FlowFacts {
  readonly step: string;
  readonly phase: string;
  /** The step the flow enters next, after a finished action or an unknown outcome (FlowState.goto). */
  readonly goto: string | null;
  /** Steps left behind, oldest first. */
  readonly trail: readonly string[];
  /** The action in flight, with the step that asked for it. Never its idempotency key (a hash of the arguments). */
  readonly inflight: { readonly action: string; readonly step: string } | null;
  /** The action whose outcome is unknown or being reconciled (never asked again, R3). */
  readonly unresolved: string | null;
  readonly resume: string | null;
  readonly returnTo: string | null;
  readonly notice: string | null;
  readonly proposed: string | null;
  readonly gen: number;
  /** Events accepted so far. */
  readonly applied: number;
  /** The names of the fields answered, sorted. No values. */
  readonly answered: readonly string[];
  /** The latest receipt's status per action, sorted by action. No receipt id, no summary. */
  readonly receipts: readonly { readonly action: string; readonly status: string }[];
}

export function flowFacts(state: FlowState): FlowFacts {
  return {
    step: state.step,
    phase: state.phase,
    goto: state.goto,
    trail: [...state.trail],
    inflight: state.inflight === null ? null : { action: state.inflight.action, step: state.inflight.step },
    unresolved: state.unresolved,
    resume: state.resume,
    returnTo: state.returnTo,
    notice: state.notice,
    proposed: state.proposed,
    gen: state.gen,
    applied: state.applied,
    answered: Object.keys(state.answers).sort(),
    receipts: Object.entries(state.receipts)
      .map(([action, r]) => ({ action, status: r.status }))
      .sort((a, b) => (a.action < b.action ? -1 : a.action > b.action ? 1 : 0)),
  };
}
