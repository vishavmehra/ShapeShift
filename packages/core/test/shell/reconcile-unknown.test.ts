// S-13, B-129: the reconcile read itself failed ("We could not check"). The flow refuses every write while the outcome is unknown (R3), so
// the review is drawn again with the booking button paused, the reason beside it, and a "Check again" button. Check again reads once more
// (3 s, then 15 s) and never runs the booking; its answer is the same as the first look's: found, not found, or still unknown.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeSite, macrotask, toReview } from './fake-site';
import type { TestSite } from './fake-site';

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
