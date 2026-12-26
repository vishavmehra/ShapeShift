// A-081: the Undo button is offered exactly while the flow would run the undo (compile/undo-offer.ts).
import { describe, expect, it } from 'vitest';
import { undoOffer } from '../../src/compile/undo-offer';
import { canRequest } from '../../src/flow/guards';
import { answer, enter, newStore, request, run, toGuestDetails } from '../flow/driver';

describe('undoOffer', () => {
  it('offers nothing before a hold, and release_hold while the hold stands on later screens', () => {
    const store = newStore();
    expect(undoOffer(store.graph, store.state())).toBeNull();
    toGuestDetails(store);
    expect(store.state().step).toBe('guest_details');
    expect(undoOffer(store.graph, store.state())).toBe('release_hold');
    answer(store, 'guestName');
    answer(store, 'guestEmail');
    enter(store, 'review');
    expect(undoOffer(store.graph, store.state())).toBe('release_hold');
  });

  it('offers nothing once the hold is released, and while an outcome is unknown (R3)', () => {
    const store = newStore();
    toGuestDetails(store);
    expect(run(store, 'release_hold')).toBe(true);
    expect(undoOffer(store.graph, store.state())).toBeNull();

    const other = newStore();
    toGuestDetails(other);
    request(other, 'release_hold');
    expect(run(other, 'release_hold', 'unknown')).toBe(false); // nothing more may run while the undo is in flight
    expect(undoOffer(other.graph, other.state())).toBeNull();
  });

  it('is never ahead of the flow: offered iff the reducer would accept the request (property over a walk)', () => {
    const store = newStore();
    toGuestDetails(store);
    const seen: boolean[] = [];
    const check = (): void => {
      const offered = undoOffer(store.graph, store.state()) !== null;
      seen.push(offered);
      expect(offered).toBe(canRequest(store.graph, store.state(), 'release_hold'));
    };
    check();
    answer(store, 'guestName');
    answer(store, 'guestEmail');
    enter(store, 'review');
    check();
    request(store, 'book_room'); // the booking starts: the review is behind us and the commit is in flight
    check();
    expect(seen[0]).toBe(true);
  });
});
