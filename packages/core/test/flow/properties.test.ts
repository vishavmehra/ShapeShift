// PR-01, PR-02, PR-03 (docs/testing.md §4.1) plus the R3 "never retry" property, with fast-check.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { piiLike } from '../../src/flow/event-shape';
import { apply, reduce, replay } from '../../src/flow/reducer';
import { initialState } from '../../src/flow/state';
import type { FlowState } from '../../src/flow/state';
import { restoreFlowStore } from '../../src/flow/store';
import type { FlowEvent } from '../../src/types';
import { PRESET_IDS } from '../../src/types';
import { HOTEL_ACTIONS, RECEIPT_STATUSES, candidates, enter, newStore, receive, request, toGuestDetails, toReview, walk } from './driver';
import { hotelGraph } from './hotel';

const graph = hotelGraph();
const STEP_IDS = [...graph.steps.map((s) => s.id), 'reconcile', 'nope'];
const FIELDS = ['checkIn', 'nights', 'guests', 'room', 'guestName', 'guestEmail', 'zzz'];
const ACTIONS = [...HOTEL_ACTIONS, 'nope'];
const EVENT_IDS = Array.from({ length: 12 }, (_, i) => `e${i}`);
const TYPES = ['StepEntered', 'FieldAnswered', 'ActionRequested', 'ReceiptReceived', 'ConciergeProposed', 'ModeChanged', 'TurnAbandoned', 'ReconcileResult'];

const arbJson = fc.oneof(fc.string({ maxLength: 12 }), fc.integer(), fc.boolean(), fc.constant(null), fc.emailAddress(), fc.array(fc.integer(), { maxLength: 3 }));
const arbValue = fc.oneof(arbJson, fc.constantFrom(...FIELDS).map((f) => ({ $vault: f })));
const base = { id: fc.constantFrom(...EVENT_IDS), t: fc.nat(100_000) };
const arbReceipt = fc.record({
  action: fc.constantFrom(...ACTIONS),
  status: fc.constantFrom(...RECEIPT_STATUSES),
  receiptId: fc.string({ minLength: 1, maxLength: 6 }),
});

/** Well-formed events with random content. Ids come from a small pool so receipts can match requests. */
const arbEvent: fc.Arbitrary<FlowEvent> = fc.oneof(
  fc.record({ ...base, type: fc.constant('StepEntered' as const), stepId: fc.constantFrom(...STEP_IDS), at: fc.nat(100_000) }),
  fc.record({ ...base, type: fc.constant('FieldAnswered' as const), field: fc.constantFrom(...FIELDS), value: arbValue, via: fc.constantFrom('touch', 'keyboard', 'voice', 'head', 'switch') }),
  fc.record({ ...base, type: fc.constant('ActionRequested' as const), action: fc.constantFrom(...ACTIONS), idemKey: fc.constantFrom('k1', 'k2', 'k3') }),
  fc.record({ ...base, type: fc.constant('ReceiptReceived' as const), receipts: fc.array(arbReceipt, { minLength: 1, maxLength: 3 }), flowEventId: fc.constantFrom(...EVENT_IDS) }),
  fc.record({ ...base, type: fc.constant('ConciergeProposed' as const), stepId: fc.constantFrom(...STEP_IDS), gen: fc.nat(2) }),
  fc.record({ ...base, type: fc.constant('ModeChanged' as const), preset: fc.constantFrom(...PRESET_IDS) }),
  fc.record({ ...base, type: fc.constant('TurnAbandoned' as const), gen: fc.nat(2), reason: fc.constantFrom('timeout' as const, 'user' as const) }),
  fc.record({ ...base, type: fc.constant('ReconcileResult' as const), action: fc.constantFrom(...ACTIONS), outcome: fc.constantFrom('succeeded' as const, 'not_found' as const, 'unknown' as const) }),
) as unknown as fc.Arbitrary<FlowEvent>;

/** Garbage: anything at all in any field of an event-shaped object, plus raw junk. */
const arbJunk = fc.oneof(
  fc.anything(),
  fc.record(
    Object.fromEntries(['id', 't', 'at', 'stepId', 'field', 'value', 'via', 'action', 'idemKey', 'receipts', 'flowEventId', 'gen', 'reason', 'preset', 'outcome'].map((k) => [k, fc.anything()])) as Record<string, fc.Arbitrary<unknown>>,
    { requiredKeys: [] },
  ).chain((r) => fc.constantFrom(...TYPES).map((type) => ({ ...r, type }))),
);

function deepFreeze<T>(v: T): T {
  if (typeof v === 'object' && v !== null && !Object.isFrozen(v)) {
    Object.freeze(v);
    for (const x of Object.values(v)) deepFreeze(x);
  }
  return v;
}

const stepIds = new Set(graph.steps.map((s) => s.id));
function assertShape(s: FlowState): void {
  expect(stepIds.has(s.step) || s.step === 'reconcile').toBe(true);
  for (const t of s.trail) expect(stepIds.has(t)).toBe(true);
  if (s.inflight) expect(['running', 'reconciling']).toContain(s.phase);
  if (s.phase === 'running') expect(s.inflight).not.toBeNull();
  if (s.goto !== null) expect(['done', 'unknown']).toContain(s.phase);
  expect(Number.isInteger(s.gen) && s.gen >= 0).toBe(true);
  if (s.returnTo !== null) expect(stepIds.has(s.returnTo)).toBe(true);
}

describe('PR-01: the reducer never throws on any event sequence', () => {
  it('well-formed random events: no throw, state shape holds, input never mutated', () => {
    fc.assert(
      fc.property(fc.array(arbEvent, { maxLength: 60 }), (events) => {
        let s = deepFreeze(initialState(graph));
        events.forEach((e, i) => {
          s = deepFreeze(reduce(graph, s, deepFreeze(structuredClone(e))));
          assertShape(s);
          expect(s.applied).toBeLessThanOrEqual(i + 1);
        });
      }),
      { numRuns: 300 },
    );
  });

  it('garbage in any field: no throw, rejected as malformed or left alone', () => {
    fc.assert(
      fc.property(fc.array(fc.oneof(arbJunk, arbEvent), { maxLength: 40 }), (events) => {
        let s = initialState(graph);
        for (const e of events) {
          const r = apply(graph, s, e);
          if (r.rejected) expect(r.state).toBe(s); // rejected means "same state object"
          s = r.state;
        }
        assertShape(s);
      }),
      { numRuns: 300 },
    );
  });

  it('guided walks through the whole hotel flow keep the shape', () => {
    fc.assert(
      fc.property(fc.array(fc.nat(), { maxLength: 120 }), (picks) => {
        const store = newStore();
        walk(store, picks);
        assertShape(store.state());
      }),
      { numRuns: 200 },
    );
  });
});

describe('PR-02: replay(events) = state, deterministically', () => {
  it('replaying the same random log twice, and after a JSON round trip, gives the same state', () => {
    fc.assert(
      fc.property(fc.array(arbEvent, { maxLength: 60 }), (events) => {
        const a = replay(graph, events);
        expect(replay(graph, events)).toStrictEqual(a);
        expect(replay(graph, JSON.parse(JSON.stringify(events)))).toStrictEqual(a);
      }),
      { numRuns: 300 },
    );
  });

  it('a live store and a replay of its log agree; restore accepts the log', () => {
    fc.assert(
      fc.property(fc.array(fc.nat(), { maxLength: 150 }), (picks) => {
        const store = newStore();
        walk(store, picks);
        const log = JSON.parse(JSON.stringify(store.events())) as unknown[];
        expect(replay(graph, log)).toStrictEqual(store.state());
        expect(store.state().applied).toBe(log.length);
        expect(restoreFlowStore(graph, log)?.state()).toStrictEqual(store.state());
      }),
      { numRuns: 200 },
    );
  });

  it('the same inputs on two fresh stores give the same log', () => {
    fc.assert(
      fc.property(fc.array(fc.nat(), { maxLength: 80 }), (picks) => {
        const a = newStore();
        const b = newStore();
        walk(a, picks);
        walk(b, picks);
        expect(b.events()).toStrictEqual(a.events());
      }),
      { numRuns: 100 },
    );
  });
});

// Emails and phone numbers are caught wherever they are typed. A name-like string cannot be told
// from a place or an id, so names are kept out by the graph: personal fields are `vault: true`
// and the reducer lets those carry only a pointer. A name typed into a plain field is a
// FlowGraph authoring error (R6 limit, reported to the orchestrator).
const CONTACT = fc.oneof(fc.emailAddress(), fc.stringMatching(/^\+9\d{11}$/));
const NAME = fc.stringMatching(/^[A-Z][a-z]{5,9} [A-Z][a-z]{5,9}$/);

function expectNoLeak(picks: number[], secret: string, everywhere: boolean): void {
  const store = newStore();
  if (!everywhere) toGuestDetails(store); // start where the personal fields are
  walk(store, picks, secret, everywhere); // every step also tries to leak `secret`
  expect(JSON.stringify(store.events())).not.toContain(secret);
  expect(JSON.stringify(store.state())).not.toContain(secret);
  for (const e of store.events()) {
    if (e.type === 'FieldAnswered' && /^guest(Name|Email)$/.test(e.field)) expect(e.value).toEqual({ $vault: e.field });
    if (e.type === 'FieldAnswered' && !(typeof e.value === 'object' && e.value !== null && '$vault' in e.value)) expect(piiLike(e.value)).toBe(false);
    if (e.type === 'ReceiptReceived') for (const r of e.receipts) expect(piiLike(r.summary)).toBe(false);
  }
}

describe('PR-03: no FlowEvent contains PII-like values', () => {
  it('emails and phone numbers never reach the log, through any field or receipt summary', () => {
    fc.assert(fc.property(fc.array(fc.nat(), { maxLength: 150 }), CONTACT, (picks, secret) => expectNoLeak(picks, secret, true)), { numRuns: 200 });
  });

  it('names typed into personal (vault) fields never reach the log: only pointers do', () => {
    fc.assert(fc.property(fc.array(fc.nat(), { maxLength: 150 }), NAME, (picks, secret) => expectNoLeak(picks, secret, false)), { numRuns: 200 });
  });

  it('the detector flags emails and phone numbers but not dates, ids or counts', () => {
    for (const s of ['a@b.co', '+919876543210', '9876543210', '(555) 123-4567']) expect(piiLike(s)).toBe(true);
    for (const s of ['2027-03-14', '2027-03-14T10:00:00Z', 'SB-4821', 'H-1001', 'garden', '2']) expect(piiLike(s)).toBe(false);
    expect(piiLike({ a: [{ b: 'x@y.zz' }] })).toBe(true);
  });
});

describe('R3: an irreversible action is never requested after an unknown outcome (until not found)', () => {
  it('holds over guided walks that try book_room at every step', () => {
    fc.assert(
      fc.property(fc.array(fc.nat(), { maxLength: 200 }), (picks) => {
        const store = newStore();
        walk(store, picks, undefined, true, true);
        let blocked = false;
        for (const e of store.events()) {
          if (e.type === 'ReceiptReceived' && e.receipts.some((r) => r.action === 'book_room' && (r.status === 'unknown' || r.status === 'succeeded'))) blocked = true;
          if (e.type === 'ReconcileResult' && e.action === 'book_room') blocked = e.outcome !== 'not_found';
          if (e.type === 'ActionRequested' && e.action === 'book_room') expect(blocked).toBe(false);
        }
      }),
      { numRuns: 300 },
    );
  });
});

describe('R3 model check: exhaustive from an unknown outcome', () => {
  it('no sequence of moves books again until reconcile says not found', () => {
    const store = newStore();
    toReview(store);
    enter(store, 'commit');
    request(store, 'book_room');
    receive(store, 'unknown');
    expect(store.state()).toMatchObject({ phase: 'reconciling', unresolved: 'book_room' });

    const NOISE = new Set(['ModeChanged', 'ConciergeProposed', 'TurnAbandoned']);
    const WRITES = new Set(['book_room', 'hold_room', 'release_hold', 'extend_hold']);
    // States that differ only in facts the rules never read (other receipts, counters) are the same state.
    const key = (s: FlowState, settled: boolean): string =>
      JSON.stringify([s.step, s.phase, s.goto, s.trail, s.unresolved, s.resume, s.returnTo, s.inflight, s.receipts['hold_room']?.status, s.receipts['book_room']?.status, settled]);
    const seen = new Set<string>();
    const queue: [FlowState, boolean][] = [[store.state(), false]];
    let bookedAgain = 0;
    while (queue.length > 0) {
      const [s, settled] = queue.pop()!;
      const k = key(s, settled);
      if (seen.has(k)) continue;
      seen.add(k);
      for (const input of candidates(graph, s)) {
        if (NOISE.has(input.type)) continue;
        // Reads cannot change the outcome; leaving them out keeps the search small.
        if (input.type === 'ActionRequested' && !WRITES.has(input.action) && input.action !== 'find_booking') continue;
        const event = { ...input, id: 'e', t: 0, ...(input.type === 'StepEntered' ? { at: 0 } : {}) };
        const r = apply(graph, s, event);
        if (r.rejected) continue;
        // D-75: while an outcome is unknown nothing can be edited, by Change or by going back.
        if (r.state.unresolved !== null && input.type === 'StepEntered') expect(['collect', 'choose']).not.toContain(graph.steps.find((x) => x.id === r.state.step)?.kind);
        if (input.type === 'ActionRequested' && input.action === 'book_room' && !settled) bookedAgain += 1;
        const nowSettled = settled || (input.type === 'ReconcileResult' && input.outcome === 'not_found');
        // A booking that was found is final: nothing may book again even after not_found elsewhere.
        if (input.type === 'ReconcileResult' && input.outcome === 'succeeded') continue;
        queue.push([r.state, nowSettled]);
      }
    }
    expect(seen.size).toBeGreaterThan(20);
    expect(bookedAgain).toBe(0);
  });
});

describe('the guided walks are not hollow', () => {
  it('reach reconcile, not found, still unknown, decline and the result screen', () => {
    const seen = new Set<string>();
    for (const picks of fc.sample(fc.array(fc.nat(), { minLength: 200, maxLength: 320 }), { numRuns: 1500, seed: 7 })) {
      const store = newStore();
      store.subscribe((s, e) => {
        if (s.notice) seen.add(`notice:${s.notice}`);
        seen.add(`phase:${s.phase}`);
        if (e.type === 'ReconcileResult') seen.add(`reconcile:${e.outcome}`);
        if (e.type === 'StepEntered') seen.add(`step:${e.stepId}`);
      });
      walk(store, picks);
    }
    for (const k of ['reconcile:succeeded', 'reconcile:not_found', 'reconcile:unknown', 'step:reconcile', 'step:result', 'notice:declined', 'notice:not_found', 'phase:still_unknown']) {
      expect(seen, k).toContain(k);
    }
  }, 60_000);
});
