/**
 * The S-13 setup shared by gate-reconcile.spec.ts and book-unknown.spec.ts: the booking answer is lost in one of three ways
 * (tests/support/gate.ts loseTheAnswer, or saved late), the booking is driven to Book and answered Yes, and every attempt to
 * write a booking is counted (a second book_room would be a second write, R3).
 */
import type { Page } from '@playwright/test';
import { countDialogOpens } from './assistant';
import { answerDialog, BUTTON, bookNow, driveTo, loseTheAnswer, MODES, openInMode, RECONCILE_FIRST_MS, watchModel } from './gate';

/** The hotel's demo store (tests/support/gate.ts keeps the same name private): where a booking is written, and what that write looks like. */
export const STORE_KEY = 'seabreeze.demo.v1';
export const BOOKING_IN_STATE = '"bookings":\\{"[^"]+"';

/** Open, fail the booking answer as asked, drive to the review and press Book then Yes. */
export async function bookAndLoseTheAnswer(
  page: Page, mode: (typeof MODES)[number], fault: Parameters<typeof loseTheAnswer>[1] | 'saved-late',
): Promise<{ modelCalls: () => number; modelPaths: () => string[]; bookingWrites: () => Promise<number> }> {
  const model = await watchModel(page);
  await countDialogOpens(page);
  if (fault === 'saved-late') await saveLate(page, RECONCILE_FIRST_MS + 3_000);
  else await loseTheAnswer(page, fault);
  await countBookingWrites(page); // after the fault, so it wraps it and counts every attempt, failed or not
  await openInMode(page, mode);
  await driveTo(page, 'book');
  await bookNow(page); // one-step: the teach-back is answered first; returns with the dialog open
  await answerDialog(page, BUTTON.yes);
  return { modelCalls: model.calls, modelPaths: model.paths, bookingWrites: () => page.evaluate(() => (window as unknown as { __bookingWrites?: number }).__bookingWrites ?? 0) };
}

/** The first booking write throws (the answer is lost) and lands `delayMs` later: the 3 s read finds nothing, the 15 s read finds it. */
export async function saveLate(page: Page, delayMs: number): Promise<void> {
  await page.addInitScript(({ key, pattern, delay }) => {
    const save = Storage.prototype.setItem;
    let done = false;
    Storage.prototype.setItem = function (this: Storage, k: string, v: string): void {
      if (k === key && !done && new RegExp(pattern).test(v)) {
        done = true;
        setTimeout(() => save.call(this, k, v), delay);
        throw new Error('simulated: the call failed; the booking lands later');
      }
      save.call(this, k, v);
    };
  }, { key: STORE_KEY, pattern: BOOKING_IN_STATE, delay: delayMs });
}

/** Counts every attempt to write a booking (a second book_room would be a second write). Register last: it wraps the faults. */
export async function countBookingWrites(page: Page): Promise<void> {
  await page.addInitScript(({ key, pattern }) => {
    const w = window as unknown as { __bookingWrites: number };
    w.__bookingWrites = 0;
    const next = Storage.prototype.setItem;
    Storage.prototype.setItem = function (this: Storage, k: string, v: string): void {
      if (k === key && new RegExp(pattern).test(v)) w.__bookingWrites += 1;
      next.call(this, k, v);
    };
  }, { key: STORE_KEY, pattern: BOOKING_IN_STATE });
}
