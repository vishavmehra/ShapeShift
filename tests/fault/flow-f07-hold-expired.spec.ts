/**
 * F-07 the hold runs out in the middle of the booking (D-145, flow.md S-54, WCAG 2.2.1). The clock is installed, so
 * the test moves it: no sleeps.
 *   a. On the review: one alert two minutes before the end (it does not take focus); at the end an alert says the hold ended
 *      and the visitor is taken back to the rooms with focus on the h1; there is nothing to book; the store has no booking.
 *      The visitor holds again and books: ONE booking, from the NEW hold (two holds were ever made, different ids).
 *   b. The hold ends while the booking dialog is open and the visitor then says yes: the backend refuses, nothing is
 *      booked, the visitor is told in plain words, focus returns to "Book", and `book_room` ran once.
 * No request to /llm/*.
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { HOLD_DURATION_MS, HOLD_WARNING_MS } from '../../packages/core/src/config/thresholds';
import { expectAxeClean } from '../support/a11y';
import { expectFocusOnScreenHeading } from '../support/focus';
import { COPY, TITLE } from './support/copy';
import {
  answerDialog, counts, driveTo, expectFocusKept, expectRoomList, h1Of, MODES, openInMode, pressBook, readStore, screenOf,
  waitsOnLeanRooms, watchModel,
} from './support/hotel-flow';
import { calls, injectFaults } from './support/inject';

const alerts = (page: Page) => page.getByRole('alert');

for (const mode of MODES) {
  test(`F-07a ${mode}: the hold ends on the review; the visitor holds again and books once, from the new hold`, async ({ page, browserName }) => {
    test.fixme(browserName === 'webkit', 'fake clock slows axe in WebKit (B5)');
    waitsOnLeanRooms(mode);
    const model = watchModel(page);
    await injectFaults(page);
    await openInMode(page, mode);
    await driveTo(page, 'book');
    const first = Object.keys((await readStore(page)).holds);

    await page.clock.fastForward(HOLD_DURATION_MS - HOLD_WARNING_MS + 1_000); // two minutes left
    await expect(alerts(page).filter({ hasText: COPY.holdWarning })).toHaveCount(1);
    await expect(h1Of(page)).toHaveText(TITLE.review); // the warning moved nothing
    await page.clock.fastForward(HOLD_WARNING_MS); // the end (a jump, not runFor: the screen it opens is audited in real time, and runFor would fire the audit's own 4 s timeout first)
    await expect(alerts(page).filter({ hasText: COPY.holdEnded })).toHaveCount(1);
    await expectRoomList(page); // back to choosing a room (lean: the room page; the others: the list)
    await expectFocusOnScreenHeading(page);
    await expect(screenOf(page).getByRole('button', { name: COPY.book })).toHaveCount(0); // nothing left to book
    await expectAxeClean(page, `F-07a ${mode}: hold ended`);
    expect((await counts(page)).bookings).toBe(0);

    await driveTo(page, 'result'); // choose the room again, hold again, book
    await expect(h1Of(page)).toHaveText(TITLE.booked);
    const after = await readStore(page);
    expect(Object.keys(after.bookings)).toHaveLength(1);
    expect(Object.keys(after.holds)).toHaveLength(2); // the one that ended and the new one
    expect(Object.keys(after.holds).filter((id) => !first.includes(id))).toHaveLength(1);
    expect((await calls(page))['book_room']).toBe(1);
    expect(model.paths()).toEqual([]);
  });
}

test('F-07b large-simple: the hold ends while the booking dialog is open; "yes" books nothing and the visitor is taken to choose the room again', async ({ page, browserName }) => {
  test.fixme(browserName === 'webkit', 'fake clock slows axe in WebKit (B5)');
  const model = watchModel(page);
  await injectFaults(page);
  await openInMode(page, 'large-simple');
  await driveTo(page, 'book');
  await pressBook(page);
  await page.clock.fastForward(HOLD_DURATION_MS + 1_000); // the dialog stays open while the hold runs out
  await answerDialog(page, COPY.yesBook);
  // The site refused (the hold ended). The way out opens once the refusal has landed, and the "ended" words are said then,
  // after the dialog closed, where they can be heard (D-117; before this the review kept saying "held until" with Book on).
  await expect(alerts(page).filter({ hasText: COPY.holdEnded })).toHaveCount(1);
  await expectRoomList(page);
  await expectFocusOnScreenHeading(page);
  await expect(screenOf(page).getByRole('button', { name: COPY.book })).toHaveCount(0); // nothing left to book
  await expectFocusKept(page);
  await expectAxeClean(page, 'F-07b: refused booking, way out');
  expect(await counts(page)).toEqual({ holds: 1, bookings: 0 });
  expect((await calls(page))['book_room']).toBe(1);
  expect(model.paths()).toEqual([]);
});
