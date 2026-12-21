// D-91: a succeeded reversible write (the hold) is never repeated on top of itself. Going back to the
// hold step, or changing the room, means the hold is released first; the port runs that undo inside
// the new hold's one dialog (D-67). So the flow can never hold twice.
import { describe, expect, it } from 'vitest';
import { canRequest, undoFirst, why } from '../../src/flow/guards';
import { apply } from '../../src/flow/reducer';
import type { FlowState } from '../../src/flow/state';
import { createFlowStore } from '../../src/flow/store';
import type { CopyKey, FlowGraph } from '../../src/types';
import { answer, candidates, enter, newStore, request, run, toGuestDetails, toReview } from './driver';
import { hotelGraph } from './hotel';

const requested = (store: ReturnType<typeof newStore>, action: string): number =>
  store.events().filter((e) => e.type === 'ActionRequested' && e.action === action).length;

/** The visitor is on the hold step again with the first hold still standing. */
function backToHold(): ReturnType<typeof newStore> {
  const store = newStore();
  toGuestDetails(store);
  expect(enter(store, 'room_details')).toBe(true); // Back
  expect(enter(store, 'hold')).toBe(true); // and on again
  return store;
}

describe('a hold is released before it is made again (D-91)', () => {
  it('on the hold step with a hold standing: hold_room needs release_hold first, and says so', () => {
    const store = backToHold();
    expect(store.state()).toMatchObject({ step: 'hold', phase: 'collecting' });
    expect(why(store.graph, store.state(), { type: 'ActionRequested', action: 'hold_room', idemKey: 'k' })).toBe('undo_first');
    expect(canRequest(store.graph, store.state(), 'hold_room')).toBe(false);
    expect(undoFirst(store.graph, store.state(), 'hold_room')).toBe('release_hold');
    expect(canRequest(store.graph, store.state(), 'release_hold')).toBe(true); // allowed on the hold step itself
    expect(request(store, 'hold_room')).toBe(false);
  });

  it('after the undo the visitor stays on the hold step, and the new hold goes through', () => {
    const store = backToHold();
    expect(run(store, 'release_hold')).toBe(true);
    expect(store.state()).toMatchObject({ step: 'hold', phase: 'collecting', returnTo: null });
    expect(store.state().receipts['hold_room']).toBeUndefined();
    expect(undoFirst(store.graph, store.state(), 'hold_room')).toBeNull();
    expect(run(store, 'hold_room')).toBe(true);
    expect(store.state().step).toBe('quote'); // the hold is followed by the quote read (D-89)
    expect(run(store, 'quote_stay')).toBe(true);
    expect(store.state().step).toBe('guest_details');
    expect(store.state().receipts['hold_room']?.status).toBe('succeeded');
    expect([requested(store, 'hold_room'), requested(store, 'release_hold')]).toEqual([2, 1]);
  });

  it('changing the room from review walks to the hold step, which releases the old hold first', () => {
    const store = newStore();
    toReview(store);
    expect(enter(store, 'choose_room')).toBe(true); // Change: something ran on the room, so re-walk
    expect(store.state().returnTo).toBeNull();
    answer(store, 'room');
    enter(store, 'room_details');
    run(store, 'get_room_details');
    enter(store, 'hold');
    expect(request(store, 'hold_room')).toBe(false);
    expect(run(store, 'release_hold')).toBe(true);
    expect(run(store, 'hold_room')).toBe(true);
    expect(store.state().step).toBe('quote'); // the hold is followed by the quote read (D-89)
    expect(run(store, 'quote_stay')).toBe(true);
    expect(store.state().step).toBe('guest_details');
  });

  it('a hold that was never made, or already released, needs nothing first', () => {
    const fresh = newStore();
    expect(undoFirst(fresh.graph, fresh.state(), 'hold_room')).toBeNull();
    const store = newStore();
    toGuestDetails(store);
    run(store, 'release_hold');
    enter(store, 'hold');
    expect(undoFirst(store.graph, store.state(), 'hold_room')).toBeNull();
    expect(canRequest(store.graph, store.state(), 'hold_room')).toBe(true);
  });

  it('a failed or declined undo leaves the hold standing, so the new hold is still refused', () => {
    for (const status of ['error', 'cancelled', 'not_started'] as const) {
      const store = backToHold();
      run(store, 'release_hold', status);
      expect(store.state().receipts['hold_room']?.status, status).toBe('succeeded');
      expect(canRequest(store.graph, store.state(), 'hold_room'), status).toBe(false);
    }
  });

  it('an unknown undo stops with help: neither a new hold nor another undo runs (R3)', () => {
    const store = backToHold();
    run(store, 'release_hold', 'unknown');
    expect(store.state()).toMatchObject({ phase: 'still_unknown', unresolved: 'release_hold' });
    expect(canRequest(store.graph, store.state(), 'hold_room')).toBe(false);
    expect(canRequest(store.graph, store.state(), 'release_hold')).toBe(false);
  });

  it('only a reversible write is held back: one with no undo may repeat (it has no way to be undone)', () => {
    const graph: FlowGraph = {
      version: 1,
      flow: 'w',
      title_key: 'flow.w.title' as CopyKey,
      steps: [{ id: 'note', kind: 'write', action: 'hold_room', next: 'done' }, { id: 'done', kind: 'result' }],
    };
    let n = 0;
    const store = createFlowStore(graph, { now: () => (n += 10), uuid: () => `w-${(n += 1)}` });
    expect(run(store, 'hold_room')).toBe(true);
    const again = apply(graph, { ...store.state(), step: 'note', phase: 'collecting', goto: null }, { id: 'x', t: 1, type: 'ActionRequested', action: 'hold_room', idemKey: 'k2' });
    expect(again.rejected).toBeUndefined();
  });
});

// ---- exhaustive: no reachable state has two live holds ----------------------------------------

const graph = hotelGraph();
const ids = graph.steps.map((s) => s.id);
const entering = ids.map((stepId) => ({ id: 'e', t: 0, type: 'StepEntered' as const, stepId, at: 0 }));

describe('model check: from a held booking, every move keeps at most one live hold', () => {
  it('holds minus releases is 0 or 1 in every reachable state, and matches the hold receipt', () => {
    const store = newStore();
    toReview(store);
    type Node = { s: FlowState; live: number };
    const key = ({ s, live }: Node): string =>
      JSON.stringify([s.step, s.phase, s.goto, s.trail, s.unresolved, s.resume, s.returnTo, s.inflight?.action, s.receipts['hold_room']?.status, s.receipts['release_hold']?.status, s.receipts['book_room']?.status, Object.keys(s.answers).length, live]);
    const seen = new Set<string>();
    const queue: Node[] = [{ s: store.state(), live: 1 }];
    let holds = 0;
    let releases = 0;
    while (queue.length > 0) {
      const node = queue.pop()!;
      const k = key(node);
      if (seen.has(k) || seen.size >= 60_000) continue;
      seen.add(k);
      const inputs = [...entering, ...candidates(graph, node.s).filter((i) => i.type !== 'StepEntered' && !['ModeChanged', 'ConciergeProposed', 'TurnAbandoned'].includes(i.type)).map((i) => ({ ...i, id: 'e', t: 0 }))];
      for (const event of inputs) {
        const r = apply(graph, node.s, event);
        if (r.rejected) continue;
        let live = node.live;
        if (event.type === 'ReceiptReceived' && node.s.inflight) {
          const status = event.receipts.find((x) => x.action === node.s.inflight?.action)?.status;
          if (status === 'succeeded' && node.s.inflight.action === 'hold_room') { live += 1; holds += 1; }
          if (status === 'succeeded' && node.s.inflight.action === 'release_hold') { live -= 1; releases += 1; }
        }
        expect(live, JSON.stringify(event)).toBeGreaterThanOrEqual(0);
        expect(live, JSON.stringify(event)).toBeLessThanOrEqual(1);
        expect(r.state.receipts['hold_room']?.status === 'succeeded' ? 1 : 0, JSON.stringify(event)).toBe(live);
        queue.push({ s: r.state, live });
      }
    }
    expect(seen.size).toBeGreaterThan(50);
    expect(seen.size).toBeLessThan(60_000); // searched to the end, not cut off
    expect(holds).toBeGreaterThan(0); // a second hold is reachable: after a release
    expect(releases).toBeGreaterThan(0);
  }, 60_000); // a full state search: about 1 s alone, more when the whole suite runs at once
});
