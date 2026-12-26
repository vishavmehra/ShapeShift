// Flow engine scenarios: flow.md S-10 to S-13, S-50, F-08, and the R3 / R6 rules.
import { describe, expect, it } from 'vitest';
import { FLOW_EVENTS_MAX, RECONCILE_FIRST_MS, RECONCILE_SECOND_MS } from '../../src/config/thresholds';
import { buildArgs, autoRun, canAdvance, canRequest, previousStep, reconcileAction, why } from '../../src/flow/guards';
import { nextReconcile } from '../../src/flow/reconcile';
import { replay } from '../../src/flow/reducer';
import { piiLike } from '../../src/flow/event-shape';
import { restoreFlowStore } from '../../src/flow/store';
import { createDataStore } from '../../src/data/store';
import type { JsonValue, VaultKey } from '../../src/types';
import { answer, enter, newStore, receive, request, run, toGuestDetails, toReview } from './driver';
import { hotelGraph } from './hotel';

const vaultRef = (k: string): { $vault: VaultKey } => ({ $vault: k as VaultKey });

describe('happy path (S-10 to S-12): a full booking with zero model calls', () => {
  it('walks dates to result', () => {
    const store = newStore();
    expect(store.state().step).toBe('dates');
    const first = store.events()[0];
    expect(first).toMatchObject({ type: 'StepEntered', stepId: 'dates' });
    expect(first && 'at' in first ? first.at : -1).toBe(first?.t);
    toReview(store);
    expect(store.state()).toMatchObject({ step: 'review', phase: 'collecting' });
    expect(enter(store, 'commit')).toBe(true);
    expect(run(store, 'book_room')).toBe(true);
    // The store entered `result` by itself after the receipt.
    expect(store.state()).toMatchObject({ step: 'result', phase: 'collecting', unresolved: null });
    expect(store.state().applied).toBe(store.events().length);
    expect(replay(store.graph, store.events())).toStrictEqual(store.state());
  });

  it('reads and writes enter the next step on success; a failed read stays and can be retried', () => {
    const store = newStore();
    answer(store, 'checkIn'); enter(store, 'nights'); answer(store, 'nights'); enter(store, 'guests'); answer(store, 'guests'); enter(store, 'search');
    expect(autoRun(store.graph, store.state())).toBe('search_rooms');
    run(store, 'search_rooms', 'error');
    expect(store.state()).toMatchObject({ step: 'search', phase: 'failed' });
    expect(run(store, 'search_rooms')).toBe(true);
    expect(store.state().step).toBe('policies');
  });

  it('forward needs the answers; back only goes to screens the visitor saw', () => {
    const store = newStore();
    expect(canAdvance(store.graph, store.state())).toBeNull();
    expect(enter(store, 'nights')).toBe(false);
    answer(store, 'checkIn');
    expect(canAdvance(store.graph, store.state())).toBe('nights');
    enter(store, 'nights');
    expect(previousStep(store.graph, store.state())).toBe('dates');
    expect(enter(store, 'dates')).toBe(true);
    expect(store.state().answers['checkIn']).toBe('2027-03-14'); // answers survive going back
    expect(enter(store, 'review')).toBe(false); // cannot skip ahead
  });

  it('vault fields hold the flow until the value is in the vault (F-08)', () => {
    const store = newStore();
    toReview(store);
    enter(store, 'guest_details');
    expect(canAdvance(store.graph, store.state(), { hasVault: () => false })).toBeNull();
    expect(canAdvance(store.graph, store.state(), { hasVault: () => true })).toBe('review');
  });
});

describe('R3: unknown outcome reconciles and never retries (S-13)', () => {
  const toUnknown = (): ReturnType<typeof newStore> => {
    const store = newStore();
    toReview(store);
    enter(store, 'commit');
    request(store, 'book_room');
    receive(store, 'unknown');
    return store;
  };

  it('routes to the synthetic reconcile step and blocks book_room', () => {
    const store = toUnknown();
    expect(store.state()).toMatchObject({ step: 'reconcile', phase: 'reconciling', unresolved: 'book_room', resume: 'commit' });
    expect(store.events().map((e) => e.type).slice(-3)).toEqual(['ActionRequested', 'ReceiptReceived', 'StepEntered']);
    expect(request(store, 'book_room', 'brand-new-key')).toBe(false);
    expect(why(store.graph, store.state(), { type: 'ActionRequested', action: 'book_room', idemKey: 'x' })).toBe('unresolved');
    expect(reconcileAction(store.graph, store.state())).toBe('find_booking');
    expect(canRequest(store.graph, store.state(), 'book_room')).toBe(false);
  });

  it('found: ends on the result screen', () => {
    const store = toUnknown();
    run(store, 'find_booking');
    expect(store.dispatch({ type: 'ReconcileResult', action: 'book_room', outcome: 'succeeded' }).ok).toBe(true);
    expect(store.state()).toMatchObject({ step: 'result', unresolved: null });
    expect(store.state().receipts['book_room']?.status).toBe('succeeded');
  });

  it('not found: back to review with the notice, and booking is possible again', () => {
    const store = toUnknown();
    run(store, 'find_booking');
    run(store, 'find_booking', 'succeeded');
    store.dispatch({ type: 'ReconcileResult', action: 'book_room', outcome: 'not_found' });
    expect(store.state()).toMatchObject({ step: 'review', notice: 'not_found', unresolved: null });
    expect(enter(store, 'commit')).toBe(true);
    expect(canRequest(store.graph, store.state(), 'book_room')).toBe(true);
  });

  it('inconclusive: still unknown, and book_room stays blocked even after going back', () => {
    const store = toUnknown();
    run(store, 'find_booking', 'error');
    store.dispatch({ type: 'ReconcileResult', action: 'book_room', outcome: 'unknown' });
    expect(store.state().phase).toBe('still_unknown');
    expect(enter(store, 'review')).toBe(true);
    enter(store, 'commit');
    expect(canRequest(store.graph, store.state(), 'book_room')).toBe(false);
  });

  it('check again (B-129): still unknown goes back to reconciling; the write stays blocked and the read can run again', () => {
    const store = toUnknown();
    run(store, 'find_booking', 'error');
    store.dispatch({ type: 'ReconcileResult', action: 'book_room', outcome: 'unknown' });
    expect(store.state()).toMatchObject({ step: 'reconcile', phase: 'still_unknown', unresolved: 'book_room' });
    expect(enter(store, 'reconcile')).toBe(true);
    expect(store.state()).toMatchObject({ step: 'reconcile', phase: 'reconciling', unresolved: 'book_room', resume: 'commit' });
    expect(canRequest(store.graph, store.state(), 'book_room')).toBe(false); // R3: never the write
    expect(reconcileAction(store.graph, store.state())).toBe('find_booking');
    run(store, 'find_booking');
    store.dispatch({ type: 'ReconcileResult', action: 'book_room', outcome: 'not_found' });
    expect(store.state()).toMatchObject({ step: 'review', notice: 'not_found', unresolved: null });
    expect(enter(store, 'reconcile')).toBe(false); // nothing is unknown any more: no way back into a check
  });

  it('cannot conclude while a read is in flight, or without reconciling', () => {
    const store = toUnknown();
    request(store, 'find_booking');
    expect(store.dispatch({ type: 'ReconcileResult', action: 'book_room', outcome: 'not_found' }).ok).toBe(false);
    const fresh = newStore();
    expect(fresh.dispatch({ type: 'ReconcileResult', action: 'book_room', outcome: 'succeeded' }).ok).toBe(false);
  });

  it('an unknown outcome freezes every other write, so it cannot be overwritten (model-check regression)', () => {
    const store = toUnknown();
    run(store, 'find_booking', 'error');
    store.dispatch({ type: 'ReconcileResult', action: 'book_room', outcome: 'unknown' });
    enter(store, 'review');
    expect(canRequest(store.graph, store.state(), 'release_hold')).toBe(false);
    expect(canRequest(store.graph, store.state(), 'book_room')).toBe(false);
    expect(store.state().unresolved).toBe('book_room');
    enter(store, 'room_details');
    expect(canRequest(store.graph, store.state(), 'get_room_details')).toBe(true); // reads stay open
    expect(enter(store, 'hold')).toBe(true);
    expect(canRequest(store.graph, store.state(), 'hold_room')).toBe(false);
  });

  it('schedule: reads at the thresholds, never a retry of the write', () => {
    expect(nextReconcile([])).toEqual({ read: true, atMs: RECONCILE_FIRST_MS });
    expect(nextReconcile(['none'])).toEqual({ read: true, atMs: RECONCILE_SECOND_MS });
    expect(nextReconcile(['none', 'none'])).toEqual({ read: false, outcome: 'not_found' });
    expect(nextReconcile(['none', 'found'])).toEqual({ read: false, outcome: 'succeeded' });
    expect(nextReconcile(['found'])).toEqual({ read: false, outcome: 'succeeded' });
    expect(nextReconcile(['error'])).toEqual({ read: false, outcome: 'unknown' });
    expect(nextReconcile(['none', 'error'])).toEqual({ read: false, outcome: 'unknown' });
  });
});

describe('other action outcomes', () => {
  it('visitor says No in the confirmation: back to review, can try again (S-12b)', () => {
    const store = newStore();
    toReview(store);
    enter(store, 'commit');
    run(store, 'book_room', 'cancelled');
    expect(store.state()).toMatchObject({ step: 'review', notice: 'declined', phase: 'collecting' });
    expect(run(store, 'book_room')).toBe(false); // not on the commit step any more
    expect(enter(store, 'commit')).toBe(true);
  });

  it('a double activation is dropped (S-12d), and a different action is busy', () => {
    const store = newStore();
    toReview(store);
    enter(store, 'commit');
    expect(request(store, 'book_room', 'one')).toBe(true);
    expect(why(store.graph, store.state(), { type: 'ActionRequested', action: 'book_room', idemKey: 'one' })).toBe('duplicate');
    expect(why(store.graph, store.state(), { type: 'ActionRequested', action: 'find_booking', idemKey: 'two' })).toBe('busy');
    expect(enter(store, 'review')).toBe(false); // cannot leave while it runs
  });

  it('book_room needs its review first (I3, S-03) and cannot run on a finished booking', () => {
    const store = newStore();
    toReview(store);
    expect(canRequest(store.graph, store.state(), 'book_room')).toBe(false); // still on review
    enter(store, 'commit');
    run(store, 'book_room');
    expect(enter(store, 'review')).toBe(false); // booked: no way back
  });

  it('a write with an unknown outcome stops with help and is not retried', () => {
    const store = newStore();
    toGuestDetails(store);
    run(store, 'release_hold'); // a second hold needs the first one released (D-91): start from none
    enter(store, 'hold');
    run(store, 'hold_room', 'unknown');
    expect(store.state()).toMatchObject({ phase: 'still_unknown', unresolved: 'hold_room' });
    expect(canRequest(store.graph, store.state(), 'hold_room')).toBe(false);
  });

  it('stale receipts are ignored', () => {
    const store = newStore();
    answer(store, 'checkIn'); enter(store, 'nights'); answer(store, 'nights'); enter(store, 'guests'); answer(store, 'guests'); enter(store, 'search');
    request(store, 'search_rooms');
    const before = store.events().length;
    const r = store.dispatch({ type: 'ReceiptReceived', flowEventId: 'other' as never, receipts: [{ action: 'search_rooms', status: 'succeeded', receiptId: 'r' as never }] });
    expect(r).toEqual({ ok: false, reason: 'stale' });
    expect(store.events().length).toBe(before);
  });
});

describe('undo of a hold (S-11, D-34)', () => {
  const held = (): ReturnType<typeof newStore> => {
    const store = newStore();
    toGuestDetails(store);
    return store;
  };

  it('release_hold works from a later screen and sends the visitor back before the hold', () => {
    const store = held();
    expect(store.state()).toMatchObject({ step: 'guest_details' });
    expect(canRequest(store.graph, store.state(), 'release_hold')).toBe(true);
    expect(run(store, 'release_hold')).toBe(true);
    expect(store.state()).toMatchObject({ step: 'room_details', phase: 'collecting' });
    expect(store.state().receipts['hold_room']).toBeUndefined();
    expect(store.state().receipts['release_hold']?.status).toBe('succeeded');
    expect(canRequest(store.graph, store.state(), 'release_hold')).toBe(false); // nothing left to undo
    expect(enter(store, 'hold')).toBe(true); // and the room can be held again
    expect(run(store, 'hold_room')).toBe(true);
    expect(store.state().step).toBe('quote'); // the hold is followed by the quote read (D-89)
    expect(run(store, 'quote_stay')).toBe(true);
    expect(store.state().step).toBe('guest_details');
  });

  it('is refused before any hold, while booking runs, and after booking', () => {
    const fresh = newStore();
    expect(canRequest(fresh.graph, fresh.state(), 'release_hold')).toBe(false);
    const store = held();
    answer(store, 'guestName'); answer(store, 'guestEmail'); enter(store, 'review'); enter(store, 'commit');
    expect(canRequest(store.graph, store.state(), 'release_hold')).toBe(false); // on the irreversible step
    request(store, 'book_room');
    expect(canRequest(store.graph, store.state(), 'release_hold')).toBe(false); // in flight
    receive(store, 'unknown');
    expect(canRequest(store.graph, store.state(), 'release_hold')).toBe(false); // outcome unknown: do not touch the hold
  });

  it('declining the undo keeps the hold; an unknown undo stops with help', () => {
    const declined = held();
    run(declined, 'release_hold', 'cancelled');
    expect(declined.state()).toMatchObject({ step: 'guest_details', notice: 'declined' });
    expect(declined.state().receipts['hold_room']?.status).toBe('succeeded');
    const unknown = held();
    run(unknown, 'release_hold', 'unknown');
    expect(unknown.state()).toMatchObject({ phase: 'still_unknown', unresolved: 'release_hold' });
    expect(canAdvance(unknown.graph, unknown.state())).toBeNull();
  });
});

describe('extend a hold: "More time" (S-54, D-57)', () => {
  const held = (): ReturnType<typeof newStore> => {
    const store = newStore();
    toGuestDetails(store);
    return store;
  };

  it('extend_hold works from a later screen and changes nothing but the receipt', () => {
    const store = held();
    expect(canRequest(store.graph, store.state(), 'extend_hold')).toBe(true);
    const before = store.state();
    expect(run(store, 'extend_hold')).toBe(true);
    expect(store.state()).toMatchObject({ step: 'guest_details', phase: 'collecting', trail: before.trail, unresolved: null });
    expect(store.state().receipts['hold_room']?.status).toBe('succeeded');
    expect(store.state().receipts['extend_hold']?.status).toBe('succeeded');
    expect(canRequest(store.graph, store.state(), 'extend_hold')).toBe(true); // as often as needed
    expect(run(store, 'extend_hold')).toBe(true);
    expect(canRequest(store.graph, store.state(), 'release_hold')).toBe(true); // and the hold can still be undone
  });

  it('works on the review screen too, and the booking continues after it', () => {
    const store = held();
    answer(store, 'guestName'); answer(store, 'guestEmail'); enter(store, 'review');
    expect(run(store, 'extend_hold')).toBe(true);
    expect(store.state().step).toBe('review');
    expect(enter(store, 'commit')).toBe(true);
  });

  it('is refused with no hold, on the booking step, while booking runs, and after booking', () => {
    const fresh = newStore();
    expect(canRequest(fresh.graph, fresh.state(), 'extend_hold')).toBe(false);
    const store = held();
    answer(store, 'guestName'); answer(store, 'guestEmail'); enter(store, 'review'); enter(store, 'commit');
    expect(canRequest(store.graph, store.state(), 'extend_hold')).toBe(false);
    request(store, 'book_room');
    expect(canRequest(store.graph, store.state(), 'extend_hold')).toBe(false);
    receive(store, 'succeeded');
    expect(store.state().step).toBe('result');
    expect(canRequest(store.graph, store.state(), 'extend_hold')).toBe(false);
  });

  it('a hold that was released cannot be extended', () => {
    const store = held();
    run(store, 'release_hold');
    expect(canRequest(store.graph, store.state(), 'extend_hold')).toBe(false);
  });

  it('declined or failed: the visitor keeps going; unknown: everything that writes stops (R3)', () => {
    const declined = held();
    run(declined, 'extend_hold', 'cancelled');
    expect(declined.state()).toMatchObject({ step: 'guest_details', phase: 'collecting', notice: 'declined' });
    const failed = held();
    answer(failed, 'guestName'); answer(failed, 'guestEmail');
    run(failed, 'extend_hold', 'error');
    expect(failed.state()).toMatchObject({ step: 'guest_details', phase: 'collecting' });
    expect(failed.state().receipts['extend_hold']?.status).toBe('error');
    expect(canAdvance(failed.graph, failed.state())).toBe('review');
    const unknown = held();
    run(unknown, 'extend_hold', 'unknown');
    expect(unknown.state()).toMatchObject({ phase: 'still_unknown', unresolved: 'extend_hold' });
    expect(canRequest(unknown.graph, unknown.state(), 'release_hold')).toBe(false);
    expect(canRequest(unknown.graph, unknown.state(), 'extend_hold')).toBe(false);
  });
});

describe('privacy (R6): events never carry personal values', () => {
  it('a vault field accepts only its own pointer', () => {
    const store = newStore();
    toReview(store);
    enter(store, 'guest_details');
    const send = (value: JsonValue | { $vault: VaultKey }): unknown => store.dispatch({ type: 'FieldAnswered', field: 'guestName', value, via: 'keyboard' });
    expect(send('Asha Rao')).toEqual({ ok: false, reason: 'vault_required' });
    expect(send(vaultRef('guestEmail'))).toEqual({ ok: false, reason: 'vault_required' });
    expect(send(vaultRef('guestName'))).toMatchObject({ ok: true });
  });

  it('plain fields refuse emails, phone numbers and vault pointers', () => {
    const store = newStore();
    const send = (value: JsonValue | { $vault: VaultKey }): unknown => store.dispatch({ type: 'FieldAnswered', field: 'checkIn', value, via: 'touch' });
    expect(send('asha@example.com')).toEqual({ ok: false, reason: 'pii_like' });
    expect(send('+919876543210')).toEqual({ ok: false, reason: 'pii_like' });
    expect(send(vaultRef('checkIn'))).toEqual({ ok: false, reason: 'vault_required' });
    expect(send('2027-03-14')).toMatchObject({ ok: true });
  });

  it("an opaque id picked from the site's own list is not PII-checked, but the same text typed into a collect field is", () => {
    const OBJECT_ID = '60d5ec49312345678901abcd'; // 24 hex with twelve digits in a row: piiLike takes it for a phone number
    expect(piiLike(OBJECT_ID)).toBe(true);
    const store = newStore();
    answer(store, 'checkIn'); enter(store, 'nights'); answer(store, 'nights'); enter(store, 'guests'); answer(store, 'guests'); enter(store, 'search');
    run(store, 'search_rooms');
    run(store, 'get_policies');
    expect(store.state().step).toBe('choose_room');
    expect(store.dispatch({ type: 'FieldAnswered', field: 'room', value: OBJECT_ID, via: 'touch' })).toMatchObject({ ok: true });
    expect(store.state().answers['room']).toBe(OBJECT_ID);
    // The listing demo's ids (24 digits: all of them look like a number) go through the same way.
    expect(piiLike('000000000000000000000100')).toBe(true);
    expect(store.dispatch({ type: 'FieldAnswered', field: 'room', value: '000000000000000000000100', via: 'touch' })).toMatchObject({ ok: true });
    // The other guards on a choice stand: it still cannot be a vault pointer.
    expect(store.dispatch({ type: 'FieldAnswered', field: 'room', value: vaultRef('room'), via: 'touch' })).toEqual({ ok: false, reason: 'vault_required' });
    // Typed text is still checked.
    const typed = newStore();
    expect(typed.dispatch({ type: 'FieldAnswered', field: 'checkIn', value: OBJECT_ID, via: 'keyboard' })).toEqual({ ok: false, reason: 'pii_like' });
  });

  it('a receipt summary with an email is refused', () => {
    const store = newStore();
    answer(store, 'checkIn'); enter(store, 'nights'); answer(store, 'nights'); enter(store, 'guests'); answer(store, 'guests'); enter(store, 'search');
    request(store, 'search_rooms');
    const r = store.dispatch({ type: 'ReceiptReceived', flowEventId: store.state().inflight!.eventId as never, receipts: [{ action: 'search_rooms', status: 'succeeded', receiptId: 'r' as never, summary: { who: 'a@b.co' } }] });
    expect(r).toEqual({ ok: false, reason: 'pii_like' });
  });
});

describe('session: mode, concierge, restore, cap', () => {
  it('a mode change keeps the answers and the step (S-50)', () => {
    const store = newStore();
    answer(store, 'checkIn');
    store.dispatch({ type: 'ModeChanged', preset: 'one-step' });
    expect(store.state()).toMatchObject({ step: 'dates', preset: 'one-step' });
    expect(store.state().answers['checkIn']).toBe('2027-03-14');
  });

  it('the Concierge only suggests: current generation, suggestable step; abandon bumps the generation', () => {
    const store = newStore();
    expect(store.dispatch({ type: 'ConciergeProposed', stepId: 'review', gen: 0 }).ok).toBe(true);
    expect(store.state()).toMatchObject({ proposed: 'review', step: 'dates' }); // it never navigates
    expect(store.dispatch({ type: 'ConciergeProposed', stepId: 'commit', gen: 0 })).toEqual({ ok: false, reason: 'unknown_step' });
    store.dispatch({ type: 'TurnAbandoned', gen: 0, reason: 'timeout' });
    expect(store.state()).toMatchObject({ gen: 1, proposed: null });
    expect(store.dispatch({ type: 'ConciergeProposed', stepId: 'review', gen: 0 })).toEqual({ ok: false, reason: 'stale' });
  });

  it('restores from a persisted log, and refuses a damaged one (F-08)', () => {
    const store = newStore();
    toReview(store);
    const log = JSON.parse(JSON.stringify(store.events())) as unknown[];
    const back = restoreFlowStore(store.graph, log);
    expect(back?.state()).toStrictEqual(store.state());
    expect(restoreFlowStore(store.graph, [...log.slice(0, 3), { type: 'Nope' }])).toBeNull();
    expect(restoreFlowStore(store.graph, [...log].reverse())).toBeNull();
  });

  it('caps the log at FLOW_EVENTS_MAX but still accepts the receipt of a started action', () => {
    const store = newStore();
    toReview(store);
    enter(store, 'commit');
    request(store, 'book_room');
    let guard = 0;
    while (store.events().length < FLOW_EVENTS_MAX && guard++ < FLOW_EVENTS_MAX) store.dispatch({ type: 'ModeChanged', preset: 'calm' });
    expect(store.dispatch({ type: 'ModeChanged', preset: 'calm' })).toEqual({ ok: false, reason: 'cap' });
    expect(receive(store, 'unknown')).toBe(true);
    expect(store.state().step).toBe('reconcile');
  });

  it('subscribers see each accepted event, and the version counts them', () => {
    const store = newStore();
    const seen: string[] = [];
    const off = store.subscribe((_s, e) => seen.push(e.type));
    const v = store.version();
    answer(store, 'checkIn');
    off();
    answer(store, 'checkIn');
    expect(seen).toEqual(['FieldAnswered']);
    expect(store.version()).toBe(v + 2);
  });
});

describe('buildArgs: action inputs come from answers and earlier outputs, never the vault', () => {
  it('fills hold_room, book_room and find_booking from the hotel flow', () => {
    const store = newStore();
    toReview(store);
    const data = createDataStore();
    data.put('hold_room', { holdId: 'H-1001', expiresAt: '2027-03-14T10:00:00Z' });
    const lookup = (n: string): JsonValue | undefined => data.find(n);
    const g = hotelGraph();
    const s = store.state();
    expect(buildArgs(g, s, 'hold_room', ['room', 'checkIn', 'nights', 'guests'], lookup)).toEqual({
      ok: true, args: { room: 'garden', checkIn: '2027-03-14', nights: 2, guests: 2 },
    });
    expect(buildArgs(g, s, 'book_room', ['holdId', 'room', 'checkIn', 'nights', 'guests'], lookup)).toMatchObject({ ok: true, args: { holdId: 'H-1001' } });
    expect(buildArgs(g, s, 'find_booking', ['holdId'], lookup)).toEqual({ ok: true, args: { holdId: 'H-1001' } });
    // A vault pointer is never an argument: asking for guestName finds nothing.
    expect(buildArgs(g, s, 'book_room', ['guestName'], lookup)).toEqual({ ok: false, missing: ['guestName'] });
    expect(buildArgs(g, s, 'release_hold', ['holdId'], () => undefined)).toEqual({ ok: false, missing: ['holdId'] });
  });
});
