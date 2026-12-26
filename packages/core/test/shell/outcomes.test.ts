// What the visitor sees when a write is declined, refused, or its outcome is unknown (R3, flow.md
// S-11 to S-13): nothing is retried, an unknown booking is looked up at 3 s and 15 s, and the flow
// never says "booked" unless a receipt or a read said so.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RECONCILE_FIRST_MS, RECONCILE_SECOND_MS } from '../../src/config/thresholds';
import { hotelCopyFile, macrotask, makeSite, toGuest, toReview, type TestSite } from './fake-site';

const said = (t: TestSite, key: string): string | undefined => t.surface.last.io.text(key);
const bookRuns = (t: TestSite): number => t.engine.actions.ran.filter((r) => r.name === 'book_room').length;

describe('a declined dialog', () => {
  it('changes nothing for a hold, says so, and the visitor can try again', async () => {
    const t = await makeSite();
    await t.tap('$flow.continue', { checkIn: '2027-01-20', nights: 2, guests: 1 });
    await t.tap('$flow.choose', { room: 'garden' });
    t.host.answer = 'decline';
    await t.tap('$flow.hold_room');
    expect(t.engine.actions.ran.map((r) => r.name)).not.toContain('hold_room');
    expect(t.surface.status_).toBe(said(t, 'status.declined'));
    t.host.answer = 'accept';
    await t.tap('$flow.hold_room');
    expect(t.engine.actions.ran.map((r) => r.name)).toContain('hold_room');
    expect(t.at()).toBe('guest_details');
    expect(t.host.requests).toHaveLength(2);
  });

  it('keeps the visitor at the review for a booking, runs nothing, and a second yes books', async () => {
    const t = await makeSite();
    await toReview(t);
    t.host.answer = 'decline';
    await t.tap('$flow.book_room');
    expect(bookRuns(t)).toBe(0);
    expect(t.at()).toBe('review');
    expect(t.surface.status_).toBe(said(t, 'status.declined'));
    t.host.answer = 'accept';
    await t.tap('$flow.book_room');
    expect(bookRuns(t)).toBe(1);
    expect(t.at()).toBe('result');
    expect(t.failures).toEqual([]);
  });
});

describe('a refusal from the site', () => {
  const refuse = () => ({ ok: false, code: 'HOLD_ENDED', reason: 'The hold ended.' });

  // A code the site has no words for: the generic line (the hotel's own reasons, such as HOLD_ENDED, are tested below).
  const unmapped = () => ({ ok: false, code: 'NOT_IN_THE_SITES_COPY', reason: 'No.' });

  it('does not advance to the result and does not say "booked"', async () => {
    const t = await makeSite({ behaviour: { book: unmapped } });
    await toReview(t);
    await t.tap('$flow.book_room');
    expect(t.at()).not.toBe('result');
    expect(t.site.store.state().phase).toBe('failed');
    expect(t.surface.status_).toBe(said(t, 'status.failed'));
    expect(bookRuns(t)).toBe(1); // asked once, never retried (R3)
  });

  it('shows the visitor words only from the site\'s status.reason keys, never its assistant-facing reason keys', async () => {
    const copyFile = { ...hotelCopyFile, 'status.reason.HOLD_ENDED': { text: 'That hold ended. Please hold the room again.' } };
    const t = await makeSite({ behaviour: { book: refuse }, options: { copyFile } });
    await toReview(t);
    await t.tap('$flow.book_room');
    expect(t.surface.status_).toBe(said(t, 'status.reason.HOLD_ENDED'));
    expect(t.surface.status_).not.toBe(said(t, 'reason.HOLD_ENDED'));
  });

  it('a refused read stops the flow too', async () => {
    const t = await makeSite({ behaviour: { search: () => ({ ok: false, code: 'NOT_IN_THE_SITES_COPY', reason: 'out of range' }) } });
    await t.tap('$flow.continue', { checkIn: '2027-01-20', nights: 2, guests: 1 });
    expect(t.at()).toBe('search');
    expect(t.site.store.state().phase).toBe('failed');
    expect(t.surface.status_).toBe(said(t, 'status.failed'));
  });
});

describe('an unknown outcome', () => {
  afterEach(() => vi.useRealTimers());
  // The queue measures the second wait from Date.now(), so the clock moves with the timers.
  const clock = (): typeof vi => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  const reads = (t: TestSite): number => t.engine.actions.ran.filter((r) => r.name === 'find_booking').length;
  const lost = (): never => { throw new Error('connection lost'); };
  const tick = macrotask;

  /** Taps Book, waits for the flow to start reconciling, then moves the clock in small steps until `done`. */
  async function bookAndWait(t: TestSite, done: () => boolean): Promise<number> {
    await toReview(t);
    const tapped = t.tap('$flow.book_room');
    while (t.site.store.state().phase !== 'reconciling') await tick();
    const t0 = Date.now();
    for (let spent = 0; !done() && spent <= 30_000; spent += 500) {
      await tick();
      await vi.advanceTimersByTimeAsync(500);
    }
    await tapped;
    return t0;
  }
  /** When each read ran, as ms after reconciling began. */
  const readTimes = (behave: () => unknown, at: number[]): (() => unknown) => () => {
    at.push(Date.now());
    return behave();
  };

  it('is looked up at 3 s, found, and shown as booked without running book_room again', async () => {
    clock();
    const at: number[] = [];
    const t = await makeSite({ behaviour: { book: lost, findBooking: readTimes(() => ({ found: true, bookingId: 'SB-1234', total: 5700, status: 'confirmed' }), at) } });
    const t0 = await bookAndWait(t, () => t.at() === 'result');
    expect(t.at()).toBe('result');
    expect(reads(t)).toBe(1);
    expect(at[0]! - t0).toBeGreaterThanOrEqual(RECONCILE_FIRST_MS);
    expect(at[0]! - t0).toBeLessThan(RECONCILE_FIRST_MS + 1000);
    expect(bookRuns(t)).toBe(1);
    // The result screen binds $data.book_room.bookingId: a booking the check found is stored as the booking's own output.
    expect(t.site.data.at('book_room.bookingId')).toBe('SB-1234');
    expect(t.site.data.at('book_room.total')).toBe(5700); // and what the result screen shows beside it, as the site stored it (D-160)
    expect(t.site.data.at('book_room.status')).toBe('confirmed');
  });

  it('is looked up again at 15 s when the first read finds nothing, then returns to the review', async () => {
    clock();
    const at: number[] = [];
    const t = await makeSite({ behaviour: { book: lost, findBooking: readTimes(() => ({ found: false }), at) } });
    const t0 = await bookAndWait(t, () => t.at() === 'review' && reads(t) === 2);
    expect(reads(t)).toBe(2);
    expect(at[0]! - t0).toBeGreaterThanOrEqual(RECONCILE_FIRST_MS);
    expect(at[1]! - t0).toBeGreaterThanOrEqual(RECONCILE_SECOND_MS);
    expect(at[1]! - t0).toBeLessThan(RECONCILE_SECOND_MS + 1000);
    expect(t.at()).toBe('review');
    expect(t.surface.status_).toBe(said(t, 'status.not_found'));
    expect(bookRuns(t)).toBe(1); // never retried (R3)
  });

  it('says it could not check when the first read fails, and asks no more', async () => {
    clock();
    const t = await makeSite({ behaviour: { book: lost, findBooking: lost } });
    await bookAndWait(t, () => t.site.store.state().phase === 'still_unknown');
    expect(t.site.store.state().phase).toBe('still_unknown');
    expect(t.surface.status_).toBe(said(t, 'status.unknown'));
    expect(t.at()).not.toBe('result');
    expect(reads(t)).toBe(1);
    expect(bookRuns(t)).toBe(1);
  });
});

describe('two taps at once', () => {
  it('run the hold once and ask once', async () => {
    const t = await makeSite();
    await toGuest(t); // hold included
    const again = await Promise.all([t.tap('$flow.hold_room'), t.tap('$flow.hold_room')]);
    expect(again).toEqual([false, false]); // the hold is done; neither tap starts another
    expect(t.engine.actions.ran.filter((r) => r.name === 'hold_room')).toHaveLength(1);
    expect(t.host.requests).toHaveLength(1);
  });

  it('on the booking: the second tap while the first runs does nothing', async () => {
    const t = await makeSite();
    await toReview(t);
    const both = await Promise.all([t.tap('$flow.book_room'), t.tap('$flow.book_room')]);
    expect(both.filter(Boolean)).toHaveLength(1);
    expect(bookRuns(t)).toBe(1);
    expect(t.host.requests).toHaveLength(2); // the hold and the booking
  });
});
