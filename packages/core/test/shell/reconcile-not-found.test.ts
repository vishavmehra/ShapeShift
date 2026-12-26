// S-13 (flow.md): the booking call came back unknown and the two reads found nothing. The review is drawn again (its show is where
// focus goes to the h1) with the notice, the in-flight state is clear, and Book is a fresh attempt: asked again, never repeated by itself (R3).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeSite, macrotask, toReview } from './fake-site';

/** Lets the press finish while the clock is fake: crypto.subtle answers on a real macrotask, so the clock moves a little after each one. */
async function finish(press: Promise<unknown>): Promise<void> {
  let done = false;
  void press.then(() => (done = true), () => (done = true));
  for (let i = 0; i < 80 && !done; i += 1) {
    await macrotask();
    await vi.advanceTimersByTimeAsync(500);
  }
  await press;
}

afterEach(() => vi.useRealTimers());

describe('a reconcile that finds nothing', () => {
  it('draws the review again with its notice and no work in flight; Book then asks again and books once', async () => {
    let attempts = 0;
    const book = (): Record<string, unknown> => {
      attempts += 1;
      if (attempts === 1) throw new Error('the answer was lost'); // the runtime reports unknown
      return { bookingId: 'SB-1234', total: 5700, status: 'confirmed' };
    };
    const t = await makeSite({ mode: 'lean', behaviour: { book, findBooking: () => ({ found: false }) } });
    await toReview(t);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] }); // from here only: the setup above runs on real timers
    const shown = t.surface.shown.length;
    const dialogs = t.host.requests.length;

    const first = t.tap('$flow.book_room');
    await finish(first);
    const state = t.site.store.state();
    expect(state.step).toBe('review');
    expect(state.notice).toBe('not_found');
    expect(state.inflight).toBeNull();
    expect(state.unresolved).toBeNull();
    expect(t.surface.shown.length).toBeGreaterThan(shown); // drawn again: focus goes to the h1 on this show
    expect(t.surface.last.plan.step).toBe('review');
    expect(t.host.requests).toHaveLength(dialogs + 1);
    expect(attempts).toBe(1); // nothing ran the booking a second time by itself

    const second = t.tap('$flow.book_room');
    await finish(second);
    expect(t.host.requests).toHaveLength(dialogs + 2); // the runtime's dialog again
    expect(attempts).toBe(2);
    expect(t.at()).toBe('result');
    expect(t.engine.streamCalls).toEqual([]);
    expect(t.failures).toEqual([]);
  });
});
