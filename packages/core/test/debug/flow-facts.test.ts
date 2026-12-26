// What the debug panel may say of a FlowState (debug/flow-facts.ts; T-696, R6): where the flow is, never what was answered.
import { describe, expect, it } from 'vitest';
import { flowFacts } from '../../src/debug/flow-facts';
import { answer, enter, newStore, request, toGuestDetails, toReview } from '../flow/driver';

describe('flowFacts', () => {
  it('names the step, the phase and the counters', () => {
    const store = newStore();
    toReview(store);
    const f = flowFacts(store.state());
    expect(f).toMatchObject({ step: 'review', phase: 'collecting', goto: null, unresolved: null, applied: store.events().length });
    expect(f.trail.length).toBeGreaterThan(3);
  });

  it('lists the NAMES of the fields answered (sorted) and never a value', () => {
    const store = newStore();
    toReview(store);
    const f = flowFacts(store.state());
    expect(f.answered).toEqual([...f.answered].sort());
    expect(f.answered).toEqual(expect.arrayContaining(['checkIn', 'guests', 'guestName', 'guestEmail', 'nights', 'room']));
    const text = JSON.stringify(f);
    expect(text).not.toContain('2027-03-14');
    expect(text).not.toContain('garden');
    expect(text).not.toContain('$vault');
  });

  it('an action in flight shows its name and step, never its idempotency key', () => {
    const store = newStore();
    answer(store, 'checkIn');
    enter(store, 'nights');
    answer(store, 'nights');
    enter(store, 'guests');
    answer(store, 'guests');
    enter(store, 'search');
    expect(request(store, 'search_rooms', 'SECRET-IDEM-KEY')).toBe(true);
    const f = flowFacts(store.state());
    expect(f.phase).toBe('running');
    expect(f.inflight).toEqual({ action: 'search_rooms', step: 'search' });
    expect(JSON.stringify(f)).not.toContain('SECRET-IDEM-KEY');
  });

  it('receipts are the latest status per action, sorted, with no receipt id', () => {
    const store = newStore();
    toGuestDetails(store);
    const f = flowFacts(store.state());
    expect(f.receipts.length).toBeGreaterThan(0);
    expect(f.receipts.map((r) => r.action)).toEqual(f.receipts.map((r) => r.action).sort());
    for (const r of f.receipts) expect(Object.keys(r).sort()).toEqual(['action', 'status']);
    expect(JSON.stringify(f)).not.toContain('r-search_rooms');
  });

  it('the preset (the visitor\'s chosen look) and the answers object are not in the facts at all', () => {
    const store = newStore();
    answer(store, 'checkIn');
    enter(store, 'nights');
    const keys = Object.keys(flowFacts(store.state())).sort();
    expect(keys).not.toContain('preset');
    expect(keys).not.toContain('answers');
    expect(keys).toEqual(['answered', 'applied', 'gen', 'goto', 'inflight', 'notice', 'phase', 'proposed', 'receipts', 'resume', 'returnTo', 'step', 'trail', 'unresolved']);
  });
});
