// Test helpers: a deterministic store, scripted moves, and a guided random walk that reaches deep
// states (reconcile, decline, not found) which blind random events almost never hit.
import { createFlowStore } from '../../src/flow/store';
import type { FlowStore } from '../../src/flow/store';
import { why } from '../../src/flow/guards';
import type { FlowEventInput } from '../../src/flow/guards';
import type { FlowState } from '../../src/flow/state';
import type { FlowGraph, ReceiptId, ReceiptStatus, VaultKey } from '../../src/types';
import { hotelGraph } from './hotel';

export const RECEIPT_STATUSES: readonly ReceiptStatus[] = ['succeeded', 'unknown', 'not_started', 'cancelled', 'error'];
export const HOTEL_ACTIONS = [
  'search_rooms', 'get_policies', 'get_room_details', 'hold_room', 'release_hold', 'extend_hold', 'quote_stay', 'book_room', 'find_booking',
] as const;

export function newStore(): FlowStore {
  let n = 0;
  let clock = 1_000;
  return createFlowStore(hotelGraph(), { now: () => (clock += 10), uuid: () => `ev-${(n += 1)}` });
}

const SAMPLE: Record<string, string | number> = { checkIn: '2027-03-14', nights: 2, guests: 2, room: 'garden' };
const VAULT = new Set(['guestName', 'guestEmail']);
const ref = (k: string): { $vault: VaultKey } => ({ $vault: k as VaultKey });

export const answer = (store: FlowStore, field: string): boolean =>
  store.dispatch({ type: 'FieldAnswered', field, value: VAULT.has(field) ? ref(field) : (SAMPLE[field] ?? 'x'), via: 'touch' }).ok;
export const enter = (store: FlowStore, stepId: string): boolean => store.dispatch({ type: 'StepEntered', stepId }).ok;
export const request = (store: FlowStore, action: string, key = `key-${action}`): boolean =>
  store.dispatch({ type: 'ActionRequested', action, idemKey: key }).ok;

/** Answer the in-flight request with `status` (the port does this after `execute`). */
export function receive(store: FlowStore, status: ReceiptStatus, id?: string): boolean {
  const inf = store.state().inflight;
  if (!inf) return false;
  return store.dispatch({
    type: 'ReceiptReceived',
    flowEventId: inf.eventId as never,
    receipts: [{ action: inf.action, status, receiptId: (id ?? `r-${inf.action}`) as ReceiptId }],
  }).ok;
}

/** Play a read/write step: request, then receive. `id` is the receipt id (real ones are unique per call). */
export const run = (store: FlowStore, action: string, status: ReceiptStatus = 'succeeded', id?: string): boolean =>
  request(store, action) && receive(store, status, id);

/** Dates, search, room, hold and quote done. Leaves the store on `guest_details`. */
export function toGuestDetails(store: FlowStore): void {
  answer(store, 'checkIn');
  enter(store, 'nights');
  answer(store, 'nights');
  enter(store, 'guests');
  answer(store, 'guests');
  enter(store, 'search');
  run(store, 'search_rooms');
  run(store, 'get_policies');
  answer(store, 'room');
  enter(store, 'room_details');
  run(store, 'get_room_details');
  enter(store, 'hold');
  run(store, 'hold_room');
  run(store, 'quote_stay'); // the quote read follows the hold by itself (D-89)
}

/** Everything up to the Book tap. Leaves the store on `review`. */
export function toReview(store: FlowStore): void {
  toGuestDetails(store);
  answer(store, 'guestName');
  answer(store, 'guestEmail');
  enter(store, 'review');
}

/** Every input worth trying in the current state, including ones the reducer must refuse. */
/** `leak` is a personal string the visitor tries to push into events; `everywhere` also tries plain fields and receipt summaries. */
export function candidates(graph: FlowGraph, s: FlowState, leak?: string, everywhere = true): FlowEventInput[] {
  const step = graph.steps.find((x) => x.id === s.step);
  const out: FlowEventInput[] = [{ type: 'ModeChanged', preset: 'large-simple' }, { type: 'ConciergeProposed', stepId: 'review', gen: s.gen }, { type: 'TurnAbandoned', gen: s.gen, reason: 'user' }];
  if (step && 'next' in step) out.push({ type: 'StepEntered', stepId: step.next });
  for (const id of new Set(s.trail)) out.push({ type: 'StepEntered', stepId: id }); // every screen behind: Back and Change
  out.push({ type: 'StepEntered', stepId: 'reconcile' });
  const names = step?.kind === 'collect' ? step.fields.map((f) => f.name) : step?.kind === 'choose' ? [step.field] : [];
  for (const f of names) {
    out.push({ type: 'FieldAnswered', field: f, value: VAULT.has(f) ? ref(f) : (SAMPLE[f] ?? 'x'), via: 'voice' });
    if (leak && (everywhere || VAULT.has(f))) out.push({ type: 'FieldAnswered', field: f, value: leak, via: 'keyboard' });
  }
  HOTEL_ACTIONS.forEach((a, i) => out.push({ type: 'ActionRequested', action: a, idemKey: `k-${a}-${s.applied}-${i}` }));
  const inf = s.inflight;
  if (inf) {
    for (const status of RECEIPT_STATUSES) {
      out.push({ type: 'ReceiptReceived', flowEventId: inf.eventId as never, receipts: [{ action: inf.action, status, receiptId: 'r' as ReceiptId, ...(leak && everywhere ? { summary: { note: leak } } : {}) }] });
    }
    out.push({ type: 'ReceiptReceived', flowEventId: 'someone-else' as never, receipts: [{ action: inf.action, status: 'succeeded', receiptId: 'r' as ReceiptId }] });
  }
  for (const outcome of ['succeeded', 'not_found', 'unknown'] as const) out.push({ type: 'ReconcileResult', action: 'book_room', outcome });
  return out;
}

const NOISE = new Set(['ModeChanged', 'ConciergeProposed', 'TurnAbandoned']);

/**
 * Dispatch one candidate per pick. Three picks in four choose among forward moves the guards
 * accept (no noise, no going back), so the walk makes real progress; the fourth chooses among everything,
 * including moves the reducer must refuse. Returns the inputs it tried.
 */
export function walk(store: FlowStore, picks: readonly number[], leak?: string, everywhere = true, stress = false): FlowEventInput[] {
  const tried: FlowEventInput[] = [];
  for (const pick of picks) {
    const all = candidates(store.graph, store.state(), leak, everywhere);
    const { trail } = store.state();
    const back = (i: FlowEventInput): boolean => i.type === 'StepEntered' && trail.includes(i.stepId);
    const live = all.filter((i) => !NOISE.has(i.type) && !back(i) && why(store.graph, store.state(), i) === null);
    // `stress`: once an outcome is unknown, try everything, including going back and booking again.
    const pool = !(stress && store.state().unresolved) && pick % 4 !== 0 && live.length > 0 ? live : stress ? all.filter((i) => !NOISE.has(i.type)) : all;
    const input = pool[Math.floor(pick / 4) % pool.length];
    if (!input) continue;
    tried.push(input);
    store.dispatch(input);
  }
  return tried;
}
