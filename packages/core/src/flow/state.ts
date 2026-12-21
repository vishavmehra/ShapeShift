// FlowState: the projection of the event log (technical-doc §4, flow.md §2.2). Pure data, JSON-safe,
// no personal values (vault answers are `{ $vault }` pointers). Single writer: the reducer.
import type { ActionName, FlowGraph, FlowStep, JsonValue, PresetId, ReceiptSummary, StepId, VaultRef } from '../types';
import { stepAction } from './lint';

/** The synthetic step after an unknown outcome (types/flow-event.ts). Never a graph step id. */
export const RECONCILE: StepId = 'reconcile';

/** Where the current step is in flow.md §2.2. `Ready` is derived by guards, not stored. */
export type StepPhase =
  | 'collecting' // inputs shown; also the state after entering a step
  | 'running' // an action is in flight
  | 'failed' // the action errored; try again or go back
  | 'done' // the action succeeded; `goto` names the next step
  | 'unknown' // outcome of an irreversible action unknown; `goto` is the reconcile step
  | 'reconciling' // reconcile reads in progress
  | 'still_unknown'; // reads were inconclusive: plain explanation plus site contact

/** A one-time message the next screen shows (flow.md S-12 "visitor says No", S-13 not found). */
export type Notice = 'declined' | 'not_found';

export interface Inflight {
  /** Id of the `ActionRequested` event; the matching receipt carries it as `flowEventId`. */
  readonly eventId: string;
  readonly action: ActionName;
  readonly idemKey: string;
  readonly step: StepId;
}

export interface FlowState {
  readonly step: StepId;
  readonly phase: StepPhase;
  /** Step the engine must enter next (after `done` or `unknown`). Entered by the store as a follow-up. */
  readonly goto: StepId | null;
  /** Steps left behind, oldest first; "back" returns to one of them. */
  readonly trail: readonly StepId[];
  readonly answers: Readonly<Record<string, JsonValue | VaultRef>>;
  readonly inflight: Inflight | null;
  /** Latest receipt summary per action. */
  readonly receipts: Readonly<Record<ActionName, ReceiptSummary>>;
  /** Action whose outcome is unknown or being reconciled. It is never requested again (R3). */
  readonly unresolved: ActionName | null;
  /** Irreversible step that went to reconcile. */
  readonly resume: StepId | null;
  /** Review step to return to once the edited step is done (Change, D-75); null on every other path. */
  readonly returnTo: StepId | null;
  readonly notice: Notice | null;
  readonly preset: PresetId | null;
  /** Step the Concierge suggested for the current turn. The visitor still has to tap. */
  readonly proposed: StepId | null;
  /** Concierge turn generation; older results are dropped. */
  readonly gen: number;
  /** Events accepted so far. Replaying N accepted events gives `applied === N`. */
  readonly applied: number;
}

/** Derived lookups over a graph. Memoised per graph object; pure. */
export interface GraphIndex {
  readonly first: StepId;
  readonly byId: ReadonlyMap<StepId, FlowStep>;
  /** Answerable field name to the step that owns it and whether it is a vault field. */
  readonly fields: ReadonlyMap<string, { readonly step: StepId; readonly vault: boolean }>;
  /** Every action the graph names (steps, undo, reconcile_with). */
  readonly actions: ReadonlySet<ActionName>;
  /** Irreversible action to the review step that precedes it. */
  readonly reviewFor: ReadonlyMap<ActionName, StepId>;
  /** Undo action (for example `release_hold`) to the write step it reverses. */
  readonly undoFor: ReadonlyMap<ActionName, StepId>;
  /** Extend action (for example `extend_hold`) to the write step it gives more time on. */
  readonly extendFor: ReadonlyMap<ActionName, StepId>;
  readonly suggestable: ReadonlySet<StepId>;
}

const cache = new WeakMap<FlowGraph, GraphIndex>();

export function indexGraph(graph: FlowGraph): GraphIndex {
  const hit = cache.get(graph);
  if (hit) return hit;
  const byId = new Map<StepId, FlowStep>();
  const fields = new Map<string, { step: StepId; vault: boolean }>();
  const actions = new Set<ActionName>();
  const reviewFor = new Map<ActionName, StepId>();
  const undoFor = new Map<ActionName, StepId>();
  const extendFor = new Map<ActionName, StepId>();
  for (const s of graph.steps) {
    byId.set(s.id, s);
    const a = stepAction(s);
    if (a) actions.add(a);
    if (s.kind === 'collect') for (const f of s.fields) fields.set(f.name, { step: s.id, vault: 'vault' in f });
    else if (s.kind === 'choose') fields.set(s.field, { step: s.id, vault: false });
    else if (s.kind === 'write') {
      if (s.undo) {
        actions.add(s.undo);
        undoFor.set(s.undo, s.id);
      }
      if (s.extend) {
        actions.add(s.extend);
        extendFor.set(s.extend, s.id);
      }
    }
    else if (s.kind === 'irreversible') actions.add(s.reconcile_with);
    else if (s.kind === 'review') reviewFor.set(s.for, s.id);
  }
  const index: GraphIndex = {
    first: graph.steps[0]?.id ?? '',
    byId,
    fields,
    actions,
    reviewFor,
    undoFor,
    extendFor,
    suggestable: new Set(graph.suggestable ?? []),
  };
  cache.set(graph, index);
  return index;
}

export function initialState(graph: FlowGraph): FlowState {
  return {
    step: indexGraph(graph).first,
    phase: 'collecting',
    goto: null,
    trail: [],
    answers: {},
    inflight: null,
    receipts: {},
    unresolved: null,
    resume: null,
    returnTo: null,
    notice: null,
    preset: null,
    proposed: null,
    gen: 0,
    applied: 0,
  };
}

/** The step after `s`, or null for a terminal step. */
export const nextOf = (s: FlowStep | undefined): StepId | null => (s && 'next' in s ? s.next : null);
