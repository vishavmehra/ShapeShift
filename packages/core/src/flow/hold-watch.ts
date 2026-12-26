// Hold watch (flow.md S-54, WCAG 2.2.1 Timing Adjustable, D-109). Pure and deterministic: the shell owns
// the timer and the DOM and calls `watchHold` on every FlowStore change and every timer tick. The model
// says which of none, live, warning and expired the live hold is in, raises each alert exactly once,
// offers the extend action while it is allowed, and names the way out once the hold has ended.
// It never moves focus (D-109): the warning is one alert, nothing more.
import { why } from './guards';
import { holdExpired, msUntilHoldWarning } from './hold-timer';
import { RECONCILE, indexGraph } from './state';
import type { FlowState } from './state';
import type { ActionName, FlowGraph, JsonValue, ReceiptId, StepId, WriteStep } from '../types';

export type HoldPhase = 'none' | 'live' | 'warning' | 'expired';

/** What the watch remembers between calls: which hold, its expiry, and which alerts were raised. */
export interface HoldWatchState {
  /** Receipt id of the hold last watched; a new hold has a new receipt, so it starts fresh. */
  readonly hold: ReceiptId | null;
  readonly expiresAtMs: number | null;
  readonly warned: boolean;
  /** Terminal for this hold: a later expiry for the same receipt never revives it. */
  readonly ended: boolean;
}

export const NO_HOLD_WATCH: HoldWatchState = { hold: null, expiresAtMs: null, warned: false, ended: false };

export interface HoldInput {
  readonly graph: FlowGraph;
  readonly flow: FlowState;
  /** The live hold's expiry in epoch ms (`readHoldExpiry`), or null when unknown. */
  readonly expiresAtMs: number | null;
  readonly nowMs: number;
}

export interface HoldView {
  readonly phase: HoldPhase;
  /** The expiry being watched, for the status line; null while phase is `none`. */
  readonly expiresAtMs: number | null;
  /** Time left; the shell turns it into the minutes of the warning copy. Null while `none`. */
  readonly msLeft: number | null;
  /** Raise this one alert now. Non-null on exactly one call per arming and per hold (the end included). */
  readonly alert: 'warning' | 'expired' | null;
  /**
   * The write's extend action while the reducer allows it, live or warning (D-117), else null. The button is bound to
   * `$flow.extend` (D-113) and the shell runs this action when it is tapped.
   */
  readonly extend: ActionName | null;
  /** Once expired: the step to enter so the visitor can hold again, if the flow allows it now. */
  readonly wayOut: StepId | null;
  /** Call `watchHold` again in this many ms (the next phase change); null when nothing is pending. */
  readonly nextInMs: number | null;
}

const IDLE: HoldView = { phase: 'none', expiresAtMs: null, msLeft: null, alert: null, extend: null, wayOut: null, nextInMs: null };

/** The standing hold the visitor is working under: a succeeded extendable write that is behind or at this step. */
function liveHold(graph: FlowGraph, flow: FlowState): { readonly write: WriteStep; readonly id: ReceiptId } | null {
  const ix = indexGraph(graph);
  const here = ix.byId.get(flow.step)?.kind;
  // Booking has begun, finished or is unknown: the hold no longer matters, and nothing may run (R3).
  // A booking the site refused (phase failed, nothing unknown) is the exception: the hold is watched again, so a hold that
  // ran out while the dialog was open gives its way out (choose the room again, hold again) the moment the refusal lands.
  if (flow.unresolved !== null || flow.step === RECONCILE || here === 'result' || (here === 'irreversible' && flow.phase !== 'failed')) return null;
  for (const id of ix.extendFor.values()) {
    const write = ix.byId.get(id);
    if (write?.kind !== 'write') continue;
    const receipt = flow.receipts[write.action];
    if (receipt?.status === 'succeeded' && (flow.trail.includes(write.id) || flow.step === write.id)) return { write, id: receipt.receiptId };
  }
  return null;
}

/**
 * The extend action while the reducer allows it. It stays offered while its own request runs, so the
 * button never vanishes under the visitor's focus.
 */
function extendOffer(graph: FlowGraph, flow: FlowState, write: WriteStep): ActionName | null {
  const action = write.extend;
  if (action === undefined) return null;
  const allowed = why(graph, flow, { type: 'ActionRequested', action, idemKey: 'probe' }) === null;
  return allowed || flow.inflight?.action === action ? action : null;
}

/** The nearest earlier step the visitor can go back to, a choice before any other: "choose the room again". */
function wayOutOf(graph: FlowGraph, flow: FlowState, write: WriteStep): StepId | null {
  const ix = indexGraph(graph);
  const at = flow.step === write.id ? flow.trail.length : flow.trail.lastIndexOf(write.id);
  const open = flow.trail.slice(0, at).reverse().filter((id) => why(graph, flow, { type: 'StepEntered', stepId: id }) === null);
  return open.find((id) => ix.byId.get(id)?.kind === 'choose') ?? open[0] ?? null;
}

/**
 * One tick. Pass the returned `state` back in next time. Alerts: `warning` once when the time left first
 * drops to HOLD_WARNING_MS (again only after an extension moved the expiry), `expired` once at the end.
 */
export function watchHold(prev: HoldWatchState, input: HoldInput): { readonly state: HoldWatchState; readonly view: HoldView } {
  const { graph, flow, nowMs } = input;
  const hold = liveHold(graph, flow);
  if (hold === null || input.expiresAtMs === null) return { state: prev, view: IDLE };
  const fresh = prev.hold !== hold.id;
  const ended = !fresh && prev.ended;
  const expiresAtMs = ended ? (prev.expiresAtMs ?? input.expiresAtMs) : input.expiresAtMs;
  // An extension moves the expiry and so re-arms the warning (the new time warns again).
  const warnedBefore = !fresh && prev.expiresAtMs === expiresAtMs && prev.warned;
  const expired = ended || holdExpired(expiresAtMs, nowMs);
  const warning = !expired && msUntilHoldWarning(expiresAtMs, nowMs) === 0;
  const phase: HoldPhase = expired ? 'expired' : warning ? 'warning' : 'live';
  const extend = expired ? null : extendOffer(graph, flow, hold.write); // visible from the first moment of a live hold (D-117)
  return {
    state: { hold: hold.id, expiresAtMs, warned: warnedBefore || warning || expired, ended: expired },
    view: {
      phase,
      expiresAtMs,
      msLeft: Math.max(0, expiresAtMs - nowMs),
      alert: expired ? (ended ? null : 'expired') : warning && !warnedBefore ? 'warning' : null,
      extend,
      wayOut: expired ? wayOutOf(graph, flow, hold.write) : null,
      nextInMs: expired ? null : warning ? expiresAtMs - nowMs : msUntilHoldWarning(expiresAtMs, nowMs),
    },
  };
}

/**
 * The newest `expiresAt` any action returned (the hotel's `hold_room` and `extend_hold` both do), as epoch ms.
 * The DataStore is written before the receipt event, so a new hold or an extension is seen with its receipt.
 */
export function readHoldExpiry(data: { find(name: string): JsonValue | undefined }): number | null {
  const value = data.find('expiresAt');
  const ms = typeof value === 'string' ? Date.parse(value) : Number.NaN;
  return Number.isFinite(ms) ? ms : null;
}
