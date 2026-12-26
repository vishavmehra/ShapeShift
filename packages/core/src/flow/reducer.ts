// The FlowStore reducer (technical-doc §4.2). PURE, deterministic and total: no clock, no random,
// no I/O, and it never throws. An event it cannot accept comes back with a `rejected` reason and the
// SAME state object, so the store simply does not log it. Because rejected events are never logged,
// replay(log) always reproduces the live state (PR-02). No model is involved anywhere (R2).
import type { ActionName, FlowEvent, FlowGraph, ReceiptSummary, StepId, WriteStep } from '../types';
import { isVaultRef, piiLike, wellFormed } from './event-shape';
import { RECONCILE, indexGraph, initialState, nextOf } from './state';
import type { FlowState, GraphIndex, Notice } from './state';

export type Rejection =
  | 'malformed' // not a well-formed event
  | 'busy' // an action is in flight or reconcile is running
  | 'duplicate' // same action, same idempotency key, already in flight or already committed
  | 'stale' // answers an older request or turn generation
  | 'unknown_step'
  | 'unknown_field'
  | 'unknown_action'
  | 'not_allowed' // legal event, wrong moment (guards)
  | 'unresolved' // outcome unknown: never request this action again (R3)
  | 'undo_first' // a reversible write still stands: release it before making it again (D-91)
  | 'vault_required' // personal field without a vault pointer
  | 'pii_like' // an email or phone number in a plain event value
  | 'cap'; // store only: FLOW_EVENTS_MAX reached

export interface Applied {
  readonly state: FlowState;
  readonly rejected?: Rejection;
}

type Patch = Partial<FlowState>;
type Outcome = Patch | Rejection;
type Handler<E extends FlowEvent> = (ix: GraphIndex, s: FlowState, e: E) => Outcome;

const INTERACTIVE = new Set(['collect', 'choose', 'info', 'review']);
/** Steps whose answers the visitor can change from the review screen. */
const EDITABLE = new Set(['collect', 'choose']);
/** Steps that ran an action on the answers before them: changing an answer under one would leave it stale. */
const RAN = new Set(['read', 'write', 'irreversible', 'info']);
const AUTO_ADVANCE = new Set(['read', 'write', 'irreversible']);

/** Step the engine moves to after `s` finishes: next of the current step, or of the reconciled one. */
const successor = (ix: GraphIndex, s: FlowState): StepId | null =>
  nextOf(ix.byId.get(s.step === RECONCILE ? (s.resume ?? '') : s.step));

/** Where Back or Change lands: the review it came from if nothing after `to` ran an action, else nowhere (walk on as usual). */
function returnAfter(ix: GraphIndex, s: FlowState, to: StepId, at: number): StepId | null {
  const origin = ix.byId.get(s.step)?.kind === 'review' ? s.step : s.returnTo;
  const kind = (id: StepId): string => ix.byId.get(id)?.kind ?? '';
  if (origin === null || !EDITABLE.has(kind(to))) return null;
  return s.trail.slice(at + 1).some((id) => RAN.has(kind(id))) ? null : origin;
}

/** A step left behind goes last in the trail, once: editing and coming back never grows it. */
const visit = (trail: readonly StepId[], id: StepId): StepId[] => [...trail.filter((t) => t !== id), id];

const answered = (ix: GraphIndex, s: FlowState): boolean => {
  const step = ix.byId.get(s.step);
  const names = step?.kind === 'collect' ? step.fields.map((f) => f.name) : step?.kind === 'choose' ? [step.field] : [];
  return names.every((n) => s.answers[n] !== undefined);
};

/** Is a forward move from the current step (not through a finished action) allowed? */
function forwardOk(ix: GraphIndex, s: FlowState): boolean {
  const kind = ix.byId.get(s.step)?.kind;
  if (kind === 'collect' || kind === 'choose') return answered(ix, s);
  return kind === 'info' || kind === 'review';
}

/** Step back to the review step for `action`, with the trail cut to before it. */
function toReview(ix: GraphIndex, s: FlowState, action: string, notice: Notice): Outcome {
  const review = ix.reviewFor.get(action);
  if (review === undefined) return 'not_allowed';
  const at = s.trail.lastIndexOf(review);
  return { step: review, phase: 'collecting', goto: null, notice, resume: null, returnTo: null, trail: at < 0 ? s.trail : s.trail.slice(0, at) };
}

/** The write an undo or extend action belongs to. */
function sideOf(ix: GraphIndex, action: ActionName): { write: WriteStep; role: 'undo' | 'extend' } | undefined {
  for (const [map, role] of [[ix.undoFor, 'undo'], [ix.extendFor, 'extend']] as const) {
    const write = ix.byId.get(map.get(action) ?? '');
    if (write?.kind === 'write') return { write, role };
  }
  return undefined;
}

/** After an undo succeeds: back to the last screen before the write, which no longer stands. */
function unwind(ix: GraphIndex, s: FlowState, write: StepId, writeAction: ActionName, undo: ReceiptSummary): Patch {
  const receipts: Record<ActionName, ReceiptSummary> = { ...s.receipts, [undo.action]: undo };
  delete receipts[writeAction];
  // On the write step itself (the hold is being replaced) nothing is left behind: stay and hold again (D-91).
  if (s.step === write) return { inflight: null, receipts, phase: 'collecting', notice: null, returnTo: null };
  let i = s.trail.lastIndexOf(write) - 1;
  while (i >= 0 && !INTERACTIVE.has(ix.byId.get(s.trail[i] ?? '')?.kind ?? '')) i--;
  return { inflight: null, receipts, step: i >= 0 ? (s.trail[i] ?? ix.first) : ix.first, trail: s.trail.slice(0, Math.max(i, 0)), phase: 'collecting', notice: null, returnTo: null };
}

const stepEntered: Handler<Extract<FlowEvent, { type: 'StepEntered' }>> = (ix, s, e) => {
  const to = e.stepId;
  if (s.inflight) return 'busy';
  if (to === RECONCILE) {
    // "Check again" after "We could not check" (S-13, B-129): the visitor asks for one more look. Reads only; the write is never re-run (R3).
    if (s.phase === 'still_unknown' && s.step === RECONCILE && s.unresolved !== null) return { phase: 'reconciling', notice: null };
    if (s.phase !== 'unknown' || s.goto !== RECONCILE) return 'not_allowed';
    return { step: RECONCILE, phase: 'reconciling', goto: null, resume: s.step, trail: [...s.trail, s.step], notice: null };
  }
  if (!ix.byId.has(to)) return 'unknown_step';
  const fresh = { phase: 'collecting', goto: null, notice: null, proposed: null, returnTo: null } as const;
  if (s.applied === 0 && to === s.step) return { ...fresh }; // the log opens with the first step
  if (s.phase === 'unknown' || s.phase === 'reconciling') return 'not_allowed';
  const cur = ix.byId.get(s.step);
  if (cur?.kind === 'result') return 'not_allowed'; // booked: no way back into the flow
  const push = s.step === RECONCILE ? s.trail : visit(s.trail, s.step);
  if (s.phase === 'done') return s.goto === to ? { ...fresh, step: to, trail: push } : 'not_allowed';
  if (s.phase === 'collecting' && to === successor(ix, s) && s.step !== RECONCILE && forwardOk(ix, s)) return { ...fresh, step: to, trail: push };
  const at = s.trail.lastIndexOf(to);
  const target = ix.byId.get(to);
  if (at < 0 || !target || !INTERACTIVE.has(target.kind)) return 'not_allowed';
  // Never edit while an outcome is unknown, by Change or by going back (the undo guard, R3).
  if (s.unresolved !== null && EDITABLE.has(target.kind)) return 'unresolved';
  const back = returnAfter(ix, s, to, at);
  // Change keeps the trail (the steps that stay behind can be changed too); an ordinary move back cuts it.
  return { ...fresh, step: to, returnTo: back, trail: back !== null && s.returnTo === null ? visit(s.trail, s.step) : s.trail.slice(0, at) };
};

const fieldAnswered: Handler<Extract<FlowEvent, { type: 'FieldAnswered' }>> = (ix, s, e) => {
  const f = ix.fields.get(e.field);
  if (!f) return 'unknown_field';
  if (f.step !== s.step || s.inflight || (s.phase !== 'collecting' && s.phase !== 'failed')) return 'not_allowed';
  if (f.vault) {
    // Personal values live in the vault only; the event may carry just the pointer (R6).
    if (!isVaultRef(e.value) || e.value.$vault !== e.field) return 'vault_required';
  } else if (isVaultRef(e.value)) {
    return 'vault_required';
  } else if (ix.byId.get(f.step)?.kind !== 'choose' && piiLike(e.value)) {
    // Only what the visitor typed is checked. A choice is an id from the site's own list (an ObjectId can hold ten digits in a row).
    return 'pii_like';
  }
  return { answers: { ...s.answers, [e.field]: e.value }, phase: 'collecting', notice: null };
};

/**
 * T-742: a choice came up empty and the visitor took one of the nearest alternatives. Only from a choose step, and only for
 * a plain field of an earlier collect step that is an argument of the read the list came from (so the alternative is
 * another way to ask the same question, never a way round a guard). The flow goes back to that step with the new
 * answer; the other answers stay, and the choice's own answer goes (it belonged to the list being replaced).
 */
const alternativeChosen: Handler<Extract<FlowEvent, { type: 'AlternativeChosen' }>> = (ix, s, e) => {
  const here = ix.byId.get(s.step);
  if (s.inflight) return 'busy';
  const f = ix.fields.get(e.field);
  if (!f) return 'unknown_field';
  if (f.vault) return 'vault_required';
  if (here?.kind !== 'choose' || s.phase !== 'collecting') return 'not_allowed';
  const owner = ix.byId.get(f.step);
  const at = s.trail.lastIndexOf(f.step);
  const feeds = owner?.kind === 'collect' && owner.fields.some((x) => x.name === e.field && 'action' in x && x.action === here.options_from.split('.')[0]);
  if (!feeds || at < 0) return 'not_allowed';
  if (s.unresolved !== null) return 'unresolved'; // never edit while an outcome is unknown (R3)
  if (piiLike(e.value)) return 'pii_like';
  const answers = { ...s.answers, [e.field]: e.value };
  delete answers[here.field];
  return { step: f.step, trail: s.trail.slice(0, at), answers, phase: 'collecting', goto: null, notice: null, proposed: null, returnTo: null };
};

const actionRequested: Handler<Extract<FlowEvent, { type: 'ActionRequested' }>> = (ix, s, e) => {
  if (s.inflight) return e.idemKey === s.inflight.idemKey && e.action === s.inflight.action ? 'duplicate' : 'busy';
  if (!ix.actions.has(e.action)) return 'unknown_action';
  if (e.action === s.unresolved) return 'unresolved';
  const inflight = { eventId: e.id, action: e.action, idemKey: e.idemKey, step: s.step };
  if (s.phase === 'reconciling') {
    const irreversible = ix.byId.get(s.resume ?? '');
    return irreversible?.kind === 'irreversible' && irreversible.reconcile_with === e.action ? { inflight } : 'not_allowed';
  }
  const step = ix.byId.get(s.step);
  if (s.phase !== 'collecting' && s.phase !== 'failed') return 'not_allowed';
  const side = sideOf(ix, e.action);
  if (side) {
    // Undo (S-11) and extend (S-54): from any later screen or the write step itself, while the write stands and the booking has not started.
    const ok = s.unresolved === null && s.receipts[side.write.action]?.status === 'succeeded' && (s.trail.includes(side.write.id) || s.step === side.write.id) && step?.kind !== 'result' && step?.kind !== 'irreversible';
    return ok ? { inflight, phase: 'running', notice: null } : 'not_allowed';
  }
  if (step?.kind === 'info') return step.data_from === e.action ? { inflight, phase: 'running', notice: null } : 'not_allowed';
  if (step?.kind !== 'read' && step?.kind !== 'write' && step?.kind !== 'irreversible') return 'not_allowed';
  if (step.action !== e.action) return 'not_allowed';
  // R3: while any outcome is unknown, nothing that changes the world runs (so it can never be overwritten).
  if (step.kind !== 'read' && s.unresolved !== null) return 'unresolved';
  // D-91: a reversible write that still stands is released before it is made again, so there is never a second one.
  if (step.kind === 'write' && step.undo !== undefined && s.receipts[e.action]?.status === 'succeeded') return 'undo_first';
  if (step.kind === 'irreversible') {
    // I3, S-12: an irreversible action needs its review behind us, and never runs twice.
    const review = ix.reviewFor.get(e.action);
    if (review === undefined || !s.trail.includes(review)) return 'not_allowed';
    if (s.receipts[e.action]?.status === 'succeeded') return 'duplicate';
  }
  return { inflight, phase: 'running', notice: null };
};

const receiptReceived: Handler<Extract<FlowEvent, { type: 'ReceiptReceived' }>> = (ix, s, e) => {
  const inf = s.inflight;
  if (!inf || inf.eventId !== e.flowEventId) return 'stale';
  const mine = e.receipts.find((r) => r.action === inf.action);
  if (!mine) return 'stale';
  if (piiLike(mine.summary)) return 'pii_like';
  const base: Patch = { inflight: null, receipts: { ...s.receipts, [inf.action]: mine } };
  if (s.phase === 'reconciling') return base; // the port reads the result and sends ReconcileResult
  const side = sideOf(ix, inf.action);
  // An undo or an extend is a write whatever screen it was pressed on, and never moves the visitor on.
  const kind = side ? 'write' : ix.byId.get(inf.step)?.kind;
  switch (mine.status) {
    case 'succeeded':
      if (side?.role === 'undo') return unwind(ix, s, side.write.id, side.write.action, mine);
      if (side) return { ...base, phase: 'collecting' };
      return AUTO_ADVANCE.has(kind ?? '') ? { ...base, phase: 'done', goto: successor(ix, s) } : { ...base, phase: 'collecting' };
    case 'unknown':
      // R3: never retry. An irreversible action reconciles; a write cannot, so it stops with help.
      if (kind === 'irreversible') return { ...base, phase: 'unknown', goto: RECONCILE, unresolved: inf.action };
      if (kind === 'write') return { ...base, phase: 'still_unknown', unresolved: inf.action };
      return { ...base, phase: 'failed' };
    case 'cancelled': {
      if (kind !== 'irreversible') return { ...base, phase: 'collecting', notice: 'declined' };
      const back = toReview(ix, s, inf.action, 'declined');
      return typeof back === 'string' ? back : { ...base, ...back };
    }
    default:
      // A failed undo or extend leaves the screen as it was; the receipt status tells the UI.
      return { ...base, phase: side ? 'collecting' : 'failed' };
  }
};

const reconcileResult: Handler<Extract<FlowEvent, { type: 'ReconcileResult' }>> = (ix, s, e) => {
  if (s.phase !== 'reconciling' || s.inflight || e.action !== s.unresolved) return 'not_allowed';
  if (e.outcome === 'unknown') return { phase: 'still_unknown' };
  if (e.outcome === 'not_found') {
    const back = toReview(ix, s, e.action, 'not_found');
    return typeof back === 'string' ? back : { ...back, unresolved: null };
  }
  const was = s.receipts[e.action];
  return {
    phase: 'done',
    goto: successor(ix, s),
    unresolved: null,
    receipts: was ? { ...s.receipts, [e.action]: { ...was, status: 'succeeded' } } : s.receipts,
  };
};

const HANDLERS: { [T in FlowEvent['type']]: Handler<Extract<FlowEvent, { type: T }>> } = {
  StepEntered: stepEntered,
  FieldAnswered: fieldAnswered,
  ActionRequested: actionRequested,
  ReceiptReceived: receiptReceived,
  AlternativeChosen: alternativeChosen,
  ReconcileResult: reconcileResult,
  ConciergeProposed: (ix, s, e) =>
    e.gen !== s.gen ? 'stale' : ix.suggestable.has(e.stepId) ? { proposed: e.stepId } : 'unknown_step',
  TurnAbandoned: (_ix, s, e) => (e.gen === s.gen ? { gen: s.gen + 1, proposed: null } : 'stale'),
  ModeChanged: (_ix, _s, e) => ({ preset: e.preset }),
};

/** Apply one event. Total: any input yields a state, and an unusable event yields `rejected`. */
export function apply(graph: FlowGraph, state: FlowState, event: unknown): Applied {
  if (!wellFormed(event)) return { state, rejected: 'malformed' };
  const handler = HANDLERS[event.type] as Handler<FlowEvent>;
  const out = handler(indexGraph(graph), state, event);
  if (typeof out === 'string') return { state, rejected: out };
  return { state: { ...state, ...out, applied: state.applied + 1 } };
}

export const reduce = (graph: FlowGraph, state: FlowState, event: unknown): FlowState => apply(graph, state, event).state;

/** Rebuild the state from a log (tab restore, flow.md F-08). Rejected events are skipped. */
export function replay(graph: FlowGraph, events: readonly unknown[]): FlowState {
  return events.reduce<FlowState>((s, e) => reduce(graph, s, e), initialState(graph));
}
