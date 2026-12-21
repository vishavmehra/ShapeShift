// "Change" on the review screen (D-75, S-10 step 8): `$flow.change` returns to the step that owns a
// review group; once that step is done the flow comes back to review instead of walking every step
// again. Never while an outcome is unknown (the undo guard), and never past an action that already
// ran on the answer being changed.
import { describe, expect, it } from 'vitest';
import { canAdvance, changeTarget, why } from '../../src/flow/guards';
import { apply } from '../../src/flow/reducer';
import type { FlowState } from '../../src/flow/state';
import { createFlowStore } from '../../src/flow/store';
import type { CopyKey, FlowGraph, FlowStep, ReceiptId, VaultKey } from '../../src/types';
import { HOTEL_ACTIONS, RECEIPT_STATUSES, answer, enter, newStore, receive, request, run, toReview } from './driver';
import { hotelGraph } from './hotel';

const key = (s: string): CopyKey => s as CopyKey;

// ---- a small flow where the steps between the edited one and review are not actions -----------

const MINI: FlowGraph = {
  version: 1,
  flow: 'mini',
  title_key: key('flow.mini.title'),
  steps: [
    { id: 'a', kind: 'collect', fields: [{ name: 'checkIn', action: 'search_rooms', arg: 'checkIn' }], next: 'b' },
    { id: 'b', kind: 'collect', fields: [{ name: 'nights', action: 'search_rooms', arg: 'nights' }], next: 'review' },
    { id: 'review', kind: 'review', for: 'book_room', next: 'commit' },
    { id: 'commit', kind: 'irreversible', action: 'book_room', reconcile_with: 'find_booking', next: 'result' },
    { id: 'result', kind: 'result' },
  ],
};
function miniStore(): ReturnType<typeof createFlowStore> {
  let n = 0;
  const store = createFlowStore(MINI, { now: () => (n += 10), uuid: () => `m-${(n += 1)}` });
  answer(store, 'checkIn');
  enter(store, 'b');
  answer(store, 'nights');
  enter(store, 'review');
  return store;
}

describe('change: nothing that already ran depends on the answer', () => {
  it('Change on step a comes back to review after one tap, not through b again', () => {
    const store = miniStore();
    expect(store.state()).toMatchObject({ step: 'review', returnTo: null });
    expect(enter(store, 'a')).toBe(true);
    expect(store.state()).toMatchObject({ step: 'a', phase: 'collecting', returnTo: 'review' });
    expect(canAdvance(store.graph, store.state())).toBe('review');
    expect(canAdvance(store.graph, store.state())).not.toBe('b'); // the usual next step is not the way on
    store.dispatch({ type: 'FieldAnswered', field: 'checkIn', value: '2027-04-01', via: 'touch' });
    expect(enter(store, 'review')).toBe(true);
    expect(store.state()).toMatchObject({ step: 'review', returnTo: null, answers: { checkIn: '2027-04-01', nights: 2 } });
  });

  it('every step that stayed behind can still be changed afterwards', () => {
    const store = miniStore();
    enter(store, 'a');
    enter(store, 'review');
    expect(changeTarget(store.graph, store.state(), 'b')).toBe('b');
    expect(enter(store, 'b')).toBe(true);
    expect(store.state().returnTo).toBe('review');
    enter(store, 'review');
    expect(enter(store, 'commit')).toBe(true);
    expect(run(store, 'book_room')).toBe(true);
    expect(store.state()).toMatchObject({ step: 'result', unresolved: null, returnTo: null });
  });

  it('on the edited step, Back still goes where Back goes (the review it came from)', () => {
    const store = miniStore();
    enter(store, 'a');
    enter(store, 'review'); // cancel the change: nothing was edited
    expect(store.state()).toMatchObject({ step: 'review', returnTo: null });
  });
});

describe('change on the hotel review', () => {
  it('the details step returns straight to review, the hold stays, and the booking goes through', () => {
    const store = newStore();
    toReview(store);
    const hold = store.state().receipts['hold_room'];
    expect(changeTarget(store.graph, store.state(), 'guest_details')).toBe('guest_details');
    expect(enter(store, 'guest_details')).toBe(true);
    expect(store.state()).toMatchObject({ step: 'guest_details', returnTo: 'review' });
    expect(canAdvance(store.graph, store.state())).toBe('review');
    expect(answer(store, 'guestName')).toBe(true);
    expect(enter(store, 'review')).toBe(true);
    expect(store.state().receipts['hold_room']).toEqual(hold);
    expect(enter(store, 'commit')).toBe(true);
    expect(run(store, 'book_room')).toBe(true);
    expect(store.state().step).toBe('result');
    expect(store.events().filter((e) => e.type === 'ActionRequested' && e.action === 'hold_room')).toHaveLength(1);
    // The quote sits before the details step, so changing the details never re-runs it (D-89).
    expect(store.events().filter((e) => e.type === 'ActionRequested' && e.action === 'quote_stay')).toHaveLength(1);
  });

  it('dates, nights, guests and the room feed search and the hold, so they are walked again', () => {
    for (const target of ['dates', 'nights', 'guests', 'choose_room']) {
      const store = newStore();
      toReview(store);
      expect(enter(store, target), target).toBe(true);
      expect(store.state().returnTo, target).toBeNull();
      expect(canAdvance(store.graph, store.state()), target).not.toBe('review');
      expect(enter(store, 'review'), target).toBe(false);
    }
  });

  it('only collect and choose steps are targets, and only from review', () => {
    const store = newStore();
    toReview(store);
    for (const id of ['room_details', 'hold', 'search', 'commit', 'result', 'review', 'nope']) expect(changeTarget(store.graph, store.state(), id), id).toBeNull();
    expect(changeTarget(store.graph, store.state(), 'dates')).toBe('dates');
    enter(store, 'guest_details');
    expect(changeTarget(store.graph, store.state(), 'dates')).toBeNull(); // not on review any more
  });

  it('undoing the hold while editing clears the way back', () => {
    const store = newStore();
    toReview(store);
    enter(store, 'guest_details');
    expect(run(store, 'release_hold')).toBe(true);
    expect(store.state()).toMatchObject({ step: 'room_details', returnTo: null });
    expect(enter(store, 'review')).toBe(false);
  });

  it('declined and not-found send the visitor to review with nothing left over', () => {
    const store = newStore();
    toReview(store);
    enter(store, 'guest_details');
    enter(store, 'review');
    enter(store, 'commit');
    request(store, 'book_room');
    receive(store, 'cancelled');
    expect(store.state()).toMatchObject({ step: 'review', notice: 'declined', returnTo: null });
  });
});

describe('change is never allowed while an outcome is unknown (the undo guard)', () => {
  it('after an undo that came back unknown, review cannot go back to any step', () => {
    const store = newStore();
    toReview(store);
    request(store, 'release_hold');
    receive(store, 'unknown');
    const before = store.state();
    expect(before).toMatchObject({ step: 'review', phase: 'still_unknown', unresolved: 'release_hold' });
    for (const id of ['guest_details', 'choose_room', 'dates']) {
      expect(why(store.graph, before, { type: 'StepEntered', stepId: id }), id).toBe('unresolved');
      expect(enter(store, id), id).toBe(false);
      expect(changeTarget(store.graph, before, id), id).toBeNull();
    }
    expect(store.state()).toBe(before);
  });

  it('after an unknown booking the flow is on the reconcile step and nothing can be changed', () => {
    const store = newStore();
    toReview(store);
    enter(store, 'commit');
    request(store, 'book_room');
    receive(store, 'unknown');
    for (const id of ['guest_details', 'dates', 'review']) expect(enter(store, id), id).toBe(false);
  });
});

// ---- exhaustive: every short sequence of moves from review ------------------------------------

const graph = hotelGraph();
const kindOf = (id: string): string => graph.steps.find((s: FlowStep) => s.id === id)?.kind ?? '';
const EDITABLE = new Set(['collect', 'choose']);
const ACTING = new Set(['read', 'write', 'irreversible', 'info']);
const ids = graph.steps.map((s) => s.id);

const entering = ids.map((stepId) => ({ id: 'e', t: 0, type: 'StepEntered' as const, stepId, at: 0 }));

describe('change model check: every sequence of up to six moves from the review screen', () => {
  it('the way back to review is offered only when nothing after the edited step ran, and never past it', () => {
    const store = newStore();
    toReview(store);
    let accepted = 0;
    let shortcuts = 0;
    const dfs = (s: FlowState, depth: number): void => {
      if (depth === 0) return;
      const step = graph.steps.find((x) => x.id === s.step);
      const inputs = [
        ...entering,
        ...(step?.kind === 'collect' ? step.fields.map((f) => ({ id: 'e', t: 0, type: 'FieldAnswered' as const, field: f.name, value: 'vault' in f ? { $vault: f.name as VaultKey } : 'x', via: 'touch' as const })) : []),
      ];
      for (const event of inputs) {
        const r = apply(graph, s, event);
        if (r.rejected) continue;
        accepted += 1;
        const n = r.state;
        if (event.type === 'StepEntered') {
          const fromReview = kindOf(s.step) === 'review';
          const toEditable = EDITABLE.has(kindOf(event.stepId)) && s.trail.includes(event.stepId);
          if (fromReview && toEditable) {
            expect(s.unresolved, 'a change while an outcome is unknown').toBeNull();
            const at = s.trail.lastIndexOf(event.stepId);
            const ran = s.trail.slice(at + 1).some((id) => ACTING.has(kindOf(id)));
            expect(n.returnTo).toBe(ran ? null : s.step);
            if (n.returnTo !== null) shortcuts += 1;
          }
          // On an edited step the only ways on are the review it came from or a step already behind.
          if (s.returnTo !== null) expect(event.stepId === s.returnTo || s.trail.includes(event.stepId)).toBe(true);
          expect(n.receipts).toBe(s.receipts); // moving around never erases what already happened
        }
        if (n.returnTo !== null) {
          expect(EDITABLE.has(kindOf(n.step))).toBe(true);
          expect(kindOf(n.returnTo)).toBe('review');
        }
        dfs(n, depth - 1);
      }
    };
    dfs(store.state(), 6);
    expect(accepted).toBeGreaterThan(200);
    expect(shortcuts).toBeGreaterThan(5);
  });

  it('from an unknown undo, no sequence of moves leaves the review screen or reaches an edit', () => {
    const store = newStore();
    toReview(store);
    request(store, 'release_hold');
    receive(store, 'unknown');
    const seen = new Set<string>();
    const queue: FlowState[] = [store.state()];
    const requests = HOTEL_ACTIONS.map((action) => ({ id: 'e', t: 0, type: 'ActionRequested' as const, action, idemKey: `k-${action}` }));
    while (queue.length > 0) {
      const s = queue.pop()!;
      for (const event of [...entering, ...requests]) {
        const r = apply(graph, s, event);
        if (r.rejected) continue;
        const n = r.state;
        expect(EDITABLE.has(kindOf(n.step)), JSON.stringify(event)).toBe(false);
        expect(n.returnTo).toBeNull();
        const k = JSON.stringify([n.step, n.phase, n.trail.length, n.unresolved, n.inflight?.action, n.receipts['release_hold']?.status]);
        if (seen.has(k) || seen.size > 200) continue;
        seen.add(k);
        queue.push(n);
        // Settle the one request in flight every way a port might.
        if (n.inflight) {
          for (const status of RECEIPT_STATUSES) {
            const done = apply(graph, n, { id: 'r', t: 0, type: 'ReceiptReceived', flowEventId: n.inflight.eventId, receipts: [{ action: n.inflight.action, status, receiptId: 'r' as ReceiptId }] });
            if (done.rejected) continue;
            expect(EDITABLE.has(kindOf(done.state.step))).toBe(false);
            queue.push(done.state);
          }
        }
      }
    }
    expect(seen.size).toBeGreaterThan(1);
  });
});
