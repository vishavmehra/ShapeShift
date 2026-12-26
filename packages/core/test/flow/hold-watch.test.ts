// The hold watch (S-54, WCAG 2.2.1, D-109): none, live, warning, expired; one alert per arming;
// More time re-arms; the end is terminal and routes to the way out; and D-91 still holds through it all.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { HOLD_DURATION_MS, HOLD_WARNING_MS } from '../../src/config/thresholds';
import { createDataStore } from '../../src/data/store';
import { undoFirst } from '../../src/flow/guards';
import { NO_HOLD_WATCH, readHoldExpiry, watchHold } from '../../src/flow/hold-watch';
import type { HoldView } from '../../src/flow/hold-watch';
import type { FlowStore } from '../../src/flow/store';
import { answer, enter, newStore, receive, request, run, toGuestDetails, toReview } from './driver';

const T0 = 1_800_000_000_000;
const iso = (ms: number): string => new Date(ms).toISOString();

/** The shell's side of the watch: a clock, a DataStore, the store, and the watch state it carries. */
class Sim {
  readonly store: FlowStore = newStore();
  readonly data = createDataStore();
  now = T0;
  watch = NO_HOLD_WATCH;
  receipts = 0;
  holds = 0; // hold_room runs that succeeded
  releases = 0; // release_hold runs that succeeded

  private id = (): string => `rc-${(this.receipts += 1)}`;
  private done(action: string, ok: boolean): boolean {
    if (ok && action === 'hold_room') this.holds += 1;
    if (ok && action === 'release_hold') this.releases += 1;
    return ok;
  }
  /** A site action that succeeds: its output reaches the DataStore first, then the receipt. */
  act(action: string, output?: Record<string, string>): boolean {
    if (output !== undefined) this.data.put(action, output);
    return this.done(action, run(this.store, action, 'succeeded', this.id()));
  }
  toDetails(): this {
    toGuestDetails(this.store);
    this.data.put('hold_room', { holdId: 'h1', expiresAt: iso(this.now + HOLD_DURATION_MS) });
    this.holds = 1; // the driver's hold_room ran outside `act`
    return this;
  }
  hold(): void {
    this.act('hold_room', { holdId: 'h', expiresAt: iso(this.now + HOLD_DURATION_MS) });
    this.act('quote_stay');
  }
  extend(): boolean {
    return this.act('extend_hold', { expiresAt: iso(this.now + HOLD_DURATION_MS) });
  }
  tick(): HoldView {
    const out = watchHold(this.watch, { graph: this.store.graph, flow: this.store.state(), expiresAtMs: readHoldExpiry(this.data), nowMs: this.now });
    this.watch = out.state;
    return out.view;
  }
  at(ms: number): HoldView {
    this.now = ms;
    return this.tick();
  }
  /** What the shell does with a way out, then the visitor's next hold (D-91: the old one is released first). */
  holdAgain(wayOut: string): void {
    enter(this.store, wayOut);
    answer(this.store, 'room');
    enter(this.store, 'room_details');
    this.act('get_room_details');
    enter(this.store, 'hold');
    if (request(this.store, 'hold_room')) throw new Error('D-91: a second hold was accepted on top of the first');
    this.act('release_hold');
    this.hold();
  }
}

describe('the phases of one hold', () => {
  it('is none until a hold stands, and on the booking itself', () => {
    const sim = new Sim();
    expect(sim.tick()).toMatchObject({ phase: 'none', alert: null, extend: null, wayOut: null, nextInMs: null });
    sim.toDetails();
    expect(sim.tick().phase).toBe('live');
    const booking = new Sim();
    toReview(booking.store);
    booking.data.put('hold_room', { holdId: 'h1', expiresAt: iso(T0 + HOLD_DURATION_MS) });
    expect(booking.tick().phase).toBe('live'); // on the review the hold still matters
    enter(booking.store, 'commit');
    expect(booking.tick().phase).toBe('none'); // booking has begun: the hold no longer matters
  });

  it('live, then one warning at HOLD_WARNING_MS, then one expired alert with the way out', () => {
    const sim = new Sim().toDetails();
    const end = T0 + HOLD_DURATION_MS;
    expect(sim.at(T0)).toMatchObject({ phase: 'live', alert: null, extend: 'extend_hold', expiresAtMs: end, nextInMs: HOLD_DURATION_MS - HOLD_WARNING_MS });
    expect(sim.at(end - HOLD_WARNING_MS - 1)).toMatchObject({ phase: 'live', alert: null, extend: 'extend_hold', nextInMs: 1 });
    expect(sim.at(end - HOLD_WARNING_MS)).toMatchObject({ phase: 'warning', alert: 'warning', extend: 'extend_hold', msLeft: HOLD_WARNING_MS, nextInMs: HOLD_WARNING_MS });
    expect(sim.at(end - 1000)).toMatchObject({ phase: 'warning', alert: null, extend: 'extend_hold' }); // never again
    expect(sim.at(end)).toMatchObject({ phase: 'expired', alert: 'expired', extend: null, wayOut: 'choose_room', msLeft: 0, nextInMs: null });
    expect(sim.at(end + 5000)).toMatchObject({ phase: 'expired', alert: null, wayOut: 'choose_room' });
  });

  it('a hold seen first when already inside the warning window warns at once, once', () => {
    const sim = new Sim().toDetails();
    expect(sim.at(T0 + HOLD_DURATION_MS - 10)).toMatchObject({ phase: 'warning', alert: 'warning' });
    expect(sim.at(T0 + HOLD_DURATION_MS - 5).alert).toBeNull();
  });

  it('leaving the hold behind and coming back does not warn twice', () => {
    const sim = new Sim().toDetails();
    expect(sim.at(T0 + HOLD_DURATION_MS - HOLD_WARNING_MS).alert).toBe('warning');
    enter(sim.store, 'room_details'); // Back: the hold is not in play on this screen
    expect(sim.tick()).toMatchObject({ phase: 'none', alert: null });
    enter(sim.store, 'hold'); // and on again, the hold still standing (D-91)
    expect(sim.tick()).toMatchObject({ phase: 'warning', alert: null });
  });

  it('is none while an outcome is unknown, and never offers More time then (R3)', () => {
    const sim = new Sim();
    toReview(sim.store);
    sim.data.put('hold_room', { holdId: 'h1', expiresAt: iso(T0 + HOLD_DURATION_MS) });
    enter(sim.store, 'commit');
    run(sim.store, 'book_room', 'unknown', 'rc-x');
    expect(sim.store.state().unresolved).toBe('book_room');
    expect(sim.at(T0 + HOLD_DURATION_MS - 1000)).toMatchObject({ phase: 'none', extend: null });
  });

  it('a booking the site refused (nothing unknown) watches the hold again: a hold that ran out meanwhile gives its way out once', () => {
    const sim = new Sim();
    toReview(sim.store);
    sim.data.put('hold_room', { holdId: 'h1', expiresAt: iso(T0 + HOLD_DURATION_MS) });
    enter(sim.store, 'commit');
    sim.at(T0 + HOLD_DURATION_MS + 1000); // the dialog is open and the time runs out: nothing is said, the booking has begun
    expect(sim.tick().phase).toBe('none');
    request(sim.store, 'book_room');
    expect(sim.tick().phase).toBe('none'); // asked, not answered
    expect(receive(sim.store, 'error')).toBe(true); // refused
    expect(sim.store.state().phase).toBe('failed');
    expect(sim.tick()).toMatchObject({ phase: 'expired', alert: 'expired', extend: null, wayOut: 'choose_room' });
    expect(sim.tick().alert).toBeNull(); // once
  });

  it('has no phase without an expiry, and reads the newest expiresAt as epoch ms', () => {
    const data = createDataStore();
    expect(readHoldExpiry(data)).toBeNull();
    data.put('hold_room', { holdId: 'h1', expiresAt: iso(T0) });
    expect(readHoldExpiry(data)).toBe(T0);
    data.put('extend_hold', { expiresAt: iso(T0 + 5000) });
    expect(readHoldExpiry(data)).toBe(T0 + 5000);
    data.put('hold_room', { holdId: 'h2', expiresAt: iso(T0 + 9000) });
    expect(readHoldExpiry(data)).toBe(T0 + 9000); // a new hold is newer than the old extension
    data.put('extend_hold', { expiresAt: 'soon' });
    expect(readHoldExpiry(data)).toBeNull();
    const sim = new Sim();
    toGuestDetails(sim.store); // a hold with no expiry known
    expect(sim.tick().phase).toBe('none');
  });
});

describe('More time', () => {
  it('moves the expiry, goes back to live, and warns again once for the new time', () => {
    const sim = new Sim().toDetails();
    const first = T0 + HOLD_DURATION_MS;
    expect(sim.at(first - HOLD_WARNING_MS).alert).toBe('warning');
    expect(sim.extend()).toBe(true);
    const second = sim.now + HOLD_DURATION_MS;
    expect(sim.tick()).toMatchObject({ phase: 'live', alert: null, extend: 'extend_hold', expiresAtMs: second }); // More time stays (D-117): no focus is lost
    expect(sim.store.state().receipts['extend_hold']?.status).toBe('succeeded');
    expect(sim.at(second - HOLD_WARNING_MS)).toMatchObject({ phase: 'warning', alert: 'warning', extend: 'extend_hold' });
    expect(sim.at(second - 1).alert).toBeNull();
  });

  it('is offered only while the reducer allows it, and stays while its own request runs', () => {
    const sim = new Sim().toDetails();
    sim.at(T0 + HOLD_DURATION_MS - HOLD_WARNING_MS);
    expect(request(sim.store, 'extend_hold')).toBe(true);
    expect(sim.tick()).toMatchObject({ phase: 'warning', extend: 'extend_hold' }); // in flight: the button does not vanish
    sim.store.dispatch({ type: 'ReceiptReceived', flowEventId: sim.store.state().inflight?.eventId as never, receipts: [{ action: 'extend_hold', status: 'unknown', receiptId: 'rx' as never }] });
    expect(sim.store.state().phase).toBe('still_unknown'); // R3: an unknown extend blocks everything after it
    expect(sim.tick()).toMatchObject({ phase: 'none', extend: null });
  });

  it('a refused or declined extend leaves the warning and the old expiry as they were', () => {
    const sim = new Sim().toDetails();
    const view = sim.at(T0 + HOLD_DURATION_MS - HOLD_WARNING_MS);
    run(sim.store, 'extend_hold', 'cancelled', 'rd');
    expect(sim.tick()).toMatchObject({ phase: 'warning', alert: null, extend: 'extend_hold', expiresAtMs: view.expiresAtMs });
  });
});

describe('the end of a hold', () => {
  it('is terminal: a later expiry for the same hold never revives it', () => {
    const sim = new Sim().toDetails();
    sim.at(T0 + HOLD_DURATION_MS);
    sim.data.put('extend_hold', { expiresAt: iso(T0 + 2 * HOLD_DURATION_MS) }); // the site would refuse, but even so
    expect(sim.tick()).toMatchObject({ phase: 'expired', alert: null, extend: null });
  });

  it('routes to the room choice; the way out leads to a new hold after the old one is released (D-91)', () => {
    const sim = new Sim().toDetails();
    const view = sim.at(T0 + HOLD_DURATION_MS + 1);
    expect(view.wayOut).toBe('choose_room');
    expect(enter(sim.store, view.wayOut ?? '')).toBe(true);
    expect(sim.tick()).toMatchObject({ phase: 'none', alert: null }); // the hold is behind us now
    answer(sim.store, 'room');
    enter(sim.store, 'room_details');
    sim.act('get_room_details');
    enter(sim.store, 'hold');
    expect(undoFirst(sim.store.graph, sim.store.state(), 'hold_room')).toBe('release_hold');
    expect(request(sim.store, 'hold_room')).toBe(false);
    expect(sim.act('release_hold')).toBe(true);
    sim.hold();
    expect([sim.holds - sim.releases, sim.store.state().step]).toEqual([1, 'guest_details']);
    // The new hold is a new arming: live, then its own single warning and its own end.
    expect(sim.tick()).toMatchObject({ phase: 'live', alert: null });
    expect(sim.at(sim.now + HOLD_DURATION_MS - HOLD_WARNING_MS).alert).toBe('warning');
    expect(sim.at(sim.now + HOLD_WARNING_MS).alert).toBe('expired');
  });

  it('keeps the way out for later when it is not allowed yet, and the alert is still raised once', () => {
    const sim = new Sim().toDetails();
    request(sim.store, 'extend_hold'); // an extend is in flight at the moment the hold ends
    expect(sim.at(T0 + HOLD_DURATION_MS)).toMatchObject({ phase: 'expired', alert: 'expired', wayOut: null });
    sim.store.dispatch({ type: 'ReceiptReceived', flowEventId: sim.store.state().inflight?.eventId as never, receipts: [{ action: 'extend_hold', status: 'error', receiptId: 'rf' as never }] });
    expect(sim.tick()).toMatchObject({ phase: 'expired', alert: null, wayOut: 'choose_room' });
  });
});

describe('properties (R5)', () => {
  it('the warning fires exactly once per hold, whatever the tick times', () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: 0, max: 2 * HOLD_DURATION_MS }), { minLength: 1, maxLength: 40 }), (times) => {
        const sim = new Sim().toDetails();
        const views = [...times].sort((a, b) => a - b).map((t) => sim.at(T0 + t));
        const alerts = views.map((v) => v.alert);
        const warns = alerts.filter((a) => a === 'warning').length;
        expect(warns).toBe(views.some((v) => v.phase === 'warning') ? 1 : 0); // a tick that skips the window goes straight to the end
        expect(alerts.filter((a) => a === 'expired').length).toBe(views.some((v) => v.phase === 'expired') ? 1 : 0);
        const first = views.findIndex((v) => v.phase === 'warning');
        if (first >= 0) expect(views[first]?.alert).toBe('warning'); // raised on the first call inside the window
        if (warns === 1 && alerts.includes('expired')) expect(alerts.indexOf('warning')).toBeLessThan(alerts.indexOf('expired'));
      }),
      { numRuns: 300 },
    );
  });

  it('is deterministic: the same state and input give the same answer', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 2 * HOLD_DURATION_MS }), (t) => {
        const sim = new Sim().toDetails();
        const input = { graph: sim.store.graph, flow: sim.store.state(), expiresAtMs: readHoldExpiry(sim.data), nowMs: T0 + t };
        expect(watchHold(NO_HOLD_WATCH, input)).toEqual(watchHold(NO_HOLD_WATCH, input));
      }),
      { numRuns: 100 },
    );
  });

  type Op = { readonly kind: 'wait'; readonly ms: number } | { readonly kind: 'more' } | { readonly kind: 'again' };
  const ops = fc.array(
    fc.oneof(
      fc.record({ kind: fc.constant('wait' as const), ms: fc.integer({ min: 0, max: HOLD_DURATION_MS }) }),
      fc.constant({ kind: 'more' as const }),
      fc.constant({ kind: 'again' as const }),
    ),
    { minLength: 1, maxLength: 40 },
  );

  it('one alert per arming, the end is terminal, extend resets the timer, and there are never two holds', () => {
    fc.assert(
      fc.property(ops, (list: Op[]) => {
        const sim = new Sim().toDetails();
        let arming = 0; // bumps on every extension and every new hold
        const warned = new Map<number, number>();
        let endedAlerts = 0; // per hold
        let ended = false;
        let view = sim.tick();
        for (const op of list) {
          let renewed = false; // a new hold is a new arming, not a revival
          if (op.kind === 'wait') sim.now += op.ms;
          else if (op.kind === 'more' && view.extend !== null && sim.extend()) arming += 1;
          else if (op.kind === 'again' && view.phase === 'expired' && view.wayOut !== null) {
            sim.holdAgain(view.wayOut);
            arming += 1;
            renewed = true;
            ended = false;
            endedAlerts = 0;
          }
          const before = view.phase;
          view = sim.tick();
          if (view.alert === 'warning') warned.set(arming, (warned.get(arming) ?? 0) + 1);
          if (view.alert === 'expired') endedAlerts += 1;
          if (view.phase === 'expired') ended = true;
          expect(warned.get(arming) ?? 0).toBeLessThanOrEqual(1); // once per arming
          expect(endedAlerts).toBeLessThanOrEqual(1); // once per hold
          if (before === 'expired' && !renewed && view.phase !== 'none') expect(view.phase).toBe('expired'); // terminal
          if (ended && view.phase === 'expired') expect(view.extend).toBeNull(); // nothing to extend
          if (view.phase === 'live' || view.phase === 'warning') expect(view.extend).toBe('extend_hold'); // visible while the hold lives (D-117)
          expect(sim.holds - sim.releases).toBeLessThanOrEqual(1); // D-91
          expect(sim.holds - sim.releases).toBeGreaterThanOrEqual(0);
        }
      }),
      { numRuns: 300 },
    );
  });
});
