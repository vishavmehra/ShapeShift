// "Step n of m" goes by the screens the visitor sees (A-042): a screen that holds several steps or a write that has a
// screen of its own is one count, so the numbers neither skip nor repeat (D-156, design-doc s28). Real hotel flow.
import { describe, expect, it } from 'vitest';
import { screenProgress } from '../../src/shell/screen-progress';
import { hotelGraph } from '../flow/hotel';
import { enterStay, makeSite, toGuest, toReview, type TestSite } from './fake-site';

/** The (n, m) of every screen drawn, in order, one entry per screen change. */
const counts = (t: TestSite): string[] =>
  t.surface.shown.flatMap((s) => (s.io.chrome?.progress === undefined ? [] : [`${s.plan.step} ${s.io.chrome.progress.n}/${s.io.chrome.progress.m}`]));

describe('screens are counted, not steps', () => {
  it('large-simple: arrival + nights, guests, rooms, details, name + email, review are 1 to 6 of 6', async () => {
    const t = await makeSite({ mode: 'large-simple' });
    await toReview(t);
    expect(counts(t)).toEqual(['dates 1/6', 'guests 2/6', 'choose_room 3/6', 'room_details 4/6', 'guest_details 5/6', 'review 6/6']);
  });

  it('one-step: the hold screen is a count of its own, 1 to 8 of 8; a split step keeps one number on every page', async () => {
    const t = await makeSite({ mode: 'one-step' });
    await toGuest(t);
    expect(counts(t)).toEqual(['dates 1/8', 'nights 2/8', 'guests 3/8', 'choose_room 4/8', 'room_details 5/8', 'hold 6/8', 'guest_details 7/8']);
  });

  it('the result and a step with no screen have no number, in the pure count too', () => {
    const graph = hotelGraph();
    const all = { counted: () => true, startOf: (id: string) => id };
    expect(screenProgress(graph, 'result', { counted: (id) => id !== 'result', startOf: all.startOf })).toBeNull();
    expect(screenProgress(graph, 'nights', { counted: (id) => id === 'dates' || id === 'guests', startOf: () => 'dates' })).toEqual({ n: 1, m: 2 });
  });

  it('lean has no count at all', async () => {
    const t = await makeSite({ mode: 'lean' });
    await enterStay(t);
    expect(counts(t)).toEqual([]);
  });
});
