// S-13 (flow.md): the booking call came back unknown and the two reads found nothing. The review is drawn again (its show is where
// focus goes to the h1) with the notice, the in-flight state is clear, and Book is a fresh attempt: asked again, never repeated by itself (R3).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeSite, macrotask, toReview } from './fake-site';

/**
 * Lets the press finish while the clock is fake. crypto.subtle answers on a real thread, so how many real hops it needs depends on the machine: the loop waits for the
 * press itself (a count of hops ran out first on a slow CI runner, the 3 s sleep was then set with nobody left to move the clock). The clock moves only while something
 * waits on it, at most FAKE_LIMIT_MS in all (the same 40 s as before); the real-time bound stays under the 5 s test timeout so a stuck press fails here, with a reason.
 */
const FAKE_STEP_MS = 500;
const FAKE_LIMIT_MS = 40_000;
const REAL_LIMIT_MS = 4_000;
async function finish(press: Promise<unknown>): Promise<void> {
  let done = false;
  void press.then(() => (done = true), () => (done = true));
  const start = performance.now(); // not faked: toFake below lists only setTimeout, clearTimeout and Date
  for (let moved = 0; !done; ) {
    if (performance.now() - start > REAL_LIMIT_MS) throw new Error(`the press did not finish in ${REAL_LIMIT_MS} ms of real time (fake clock moved ${moved} ms)`);
    await macrotask();
    if (moved < FAKE_LIMIT_MS && vi.getTimerCount() > 0) {
      await vi.advanceTimersByTimeAsync(FAKE_STEP_MS);
      moved += FAKE_STEP_MS;
    }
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
