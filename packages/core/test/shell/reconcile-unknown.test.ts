// S-13, B-129: the reconcile read itself failed ("We could not check"). The flow refuses every write while the outcome is unknown (R3), so
// the review is drawn again with the booking button paused, the reason beside it, and a "Check again" button. Check again reads once more
// (3 s, then 15 s) and never runs the booking; its answer is the same as the first look's: found, not found, or still unknown.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeSite, macrotask, toReview } from './fake-site';
import type { TestSite } from './fake-site';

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

/** The booking answer is lost (unknown) and the first read fails; the later reads answer as `later` says. */
async function unreadable(later: () => Record<string, unknown>): Promise<{ t: TestSite; attempts: () => number; order: string[] }> {
  let attempts = 0;
  let reads = 0;
  const t = await makeSite({
    mode: 'lean',
    behaviour: {
      book: () => {
        attempts += 1;
        throw new Error('the answer was lost');
      },
      findBooking: () => {
        reads += 1;
        if (reads === 1) throw new Error('the check failed');
        return later();
      },
    },
  });
  await toReview(t);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] }); // from here only: the setup above runs on real timers
  // What the surface was asked, in order: a new screen starts with an empty status line, so the words must come after the draw.
  const order: string[] = [];
  const show = t.surface.show.bind(t.surface);
  const status = t.surface.status.bind(t.surface);
  t.surface.show = (plan, io) => (order.push('show'), show(plan, io));
  t.surface.status = (text) => (order.push('status'), status(text));
  await finish(t.tap('$flow.book_room'));
  return { t, attempts: () => attempts, order };
}

describe('after "We could not check"', () => {
  it('draws the review again: the booking button paused, a way to check again, the words said once it is on show', async () => {
    const { t, attempts, order } = await unreadable(() => ({ found: false }));
    const state = t.site.store.state();
    expect(state.phase).toBe('still_unknown');
    const last = t.surface.last;
    expect(last.plan.step).toBe('review');
    expect(last.io.chrome?.unsure).toBe('book_room'); // the renderer pauses that button and adds the reason and Check again
    expect(t.surface.statuses.at(-1)).toMatch(/could not check/i);
    expect(order.at(-1)).toBe('status'); // said after the screen is on show
    expect(order.lastIndexOf('show')).toBeLessThan(order.lastIndexOf('status'));
    expect(attempts()).toBe(1); // nothing ran the booking again
  });

  it('Check again reads once more and, finding nothing, returns to the review with Book ready; a second Book is asked again', async () => {
    const { t, attempts } = await unreadable(() => ({ found: false }));
    const dialogs = t.host.requests.length;
    await finish(t.tap('$flow.check_again'));
    const state = t.site.store.state();
    expect(state.step).toBe('review');
    expect(state.notice).toBe('not_found');
    expect(state.unresolved).toBeNull();
    expect(t.surface.last.io.chrome?.unsure).toBeUndefined();
    expect(attempts()).toBe(1);
    expect(t.host.requests).toHaveLength(dialogs); // the check opened no booking dialog
    await finish(t.tap('$flow.book_room'));
    expect(t.host.requests).toHaveLength(dialogs + 1); // a fresh, confirmed attempt (R3)
    expect(attempts()).toBe(2);
  });

  it('Check again that finds the booking shows the result, and the booking ran once', async () => {
    const { t, attempts } = await unreadable(() => ({ found: true, bookingId: 'SB-1234', total: 5700, status: 'confirmed' }));
    await finish(t.tap('$flow.check_again'));
    expect(t.at()).toBe('result');
    expect(attempts()).toBe(1);
    expect(t.engine.streamCalls).toEqual([]); // R2
    expect(t.failures).toEqual([]);
  });

  it('Check again is refused when nothing is unknown (a stray tap changes nothing)', async () => {
    const t = await makeSite({ mode: 'lean' });
    await toReview(t);
    const at = t.site.store.state();
    expect(await t.tap('$flow.check_again')).toBe(false);
    expect(t.site.store.state()).toEqual(at);
  });
});
