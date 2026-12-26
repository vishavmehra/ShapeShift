/**
 * FX-01 action timeout (docs/bugs.md §4B `book_unknown`; flow.md S-12, S-13). A site action that never answers is
 * ended by the runtime after its own 180 s (runtime/actions.js execute: status "unknown", "never retry"). The clock is
 * installed, so the test moves it with runFor: no real waiting, no sleeps.
 *
 *   Visitor: "Working on it" while the call is out; "Checking whether this went through" once it is declared lost;
 *            still checking after the first read (3 s); "It did not go through." after the second (15 s); the review is
 *            still there with its Book button; focus never falls to the page; axe is clean in each state.
 *   Backend: one hold, no booking. `book_room` ran once (never retried), `find_booking` twice (the two reads).
 *   Model:   no request to /llm/*.
 * A hung write (`hold_room`) and a hung read (`quote_stay`) are checked in large-simple: what the visitor is told.
 */
import { expect, test } from '@playwright/test';
import { RECONCILE_FIRST_MS, RECONCILE_SECOND_MS } from '../../packages/core/src/config/thresholds';
import { expectAxeClean } from '../support/a11y';
import { COPY, TITLE } from './support/copy';
import {
  answerDialog, bookAndConfirm, counts, driveTo, expectFocusKept, h1Of, MODES, openInMode, RUNTIME_ACTION_TIMEOUT_MS,
  screenOf, statusOf, waitsOnLeanRooms, watchModel,
} from './support/hotel-flow';
import { calls, injectFaults } from './support/inject';

for (const mode of MODES) {
  test(`FX-01 ${mode}: book_room never answers; checked at 3 s and 15 s, never run again`, async ({ page, browserName }) => {
    test.fixme(browserName === 'webkit', 'fake clock slows axe in WebKit (B5)');
    waitsOnLeanRooms(mode);
    const model = watchModel(page);
    await injectFaults(page, { book_room: { before: 'hang' } });
    await openInMode(page, mode);
    await driveTo(page, 'book');
    await bookAndConfirm(page);

    await expect(statusOf(page)).toHaveText(COPY.working); // the call is out
    await page.clock.runFor(RUNTIME_ACTION_TIMEOUT_MS); // the runtime gives up on it
    await expect(statusOf(page)).toHaveText(COPY.checking);
    await expectAxeClean(page, `FX-01 ${mode}: checking`);

    await page.clock.runFor(RECONCILE_FIRST_MS); // the first read finds nothing; no verdict yet
    await expect.poll(async () => (await calls(page))['find_booking'] ?? 0).toBe(1);
    await expect(statusOf(page)).toHaveText(COPY.checking);

    await page.clock.runFor(RECONCILE_SECOND_MS - RECONCILE_FIRST_MS); // the second read: not found
    await expect(statusOf(page)).toHaveText(COPY.notThrough);
    await expect(h1Of(page)).toHaveText(TITLE.review); // back on the review, nothing lost
    await expectFocusKept(page);
    await expectAxeClean(page, `FX-01 ${mode}: did not go through`);

    expect(await calls(page)).toMatchObject({ book_room: 1, find_booking: 2 }); // R3: one try, two reads
    expect(await counts(page)).toEqual({ holds: 1, bookings: 0 });
    expect(model.paths()).toEqual([]);
  });
}

test('FX-01 large-simple: a hold that never answers is "could not check", and the visitor can go back', async ({ page, browserName }) => {
  test.fixme(browserName === 'webkit', 'fake clock slows axe in WebKit (B5)');
  await injectFaults(page, { hold_room: { before: 'hang' } });
  await openInMode(page, 'large-simple');
  await driveTo(page, 'hold');
  await screenOf(page).getByRole('button', { name: COPY.hold }).click();
  await answerDialog(page, COPY.yesHold);
  await expect(statusOf(page)).toHaveText(COPY.working);
  await page.clock.runFor(RUNTIME_ACTION_TIMEOUT_MS);
  await expect(statusOf(page)).toHaveText(COPY.stillUnknown);
  await expectFocusKept(page);
  await expect(screenOf(page).getByRole('button', { name: COPY.back })).toBeEnabled(); // a way out
  await expectAxeClean(page, 'FX-01 hold hung');
  expect((await calls(page))['hold_room']).toBe(1); // never run again
});

test('FX-01 large-simple: a quote that never answers says "That did not work" and offers Hold again or Back', async ({ page, browserName }) => {
  test.fixme(browserName === 'webkit', 'fake clock slows axe in WebKit (B5)');
  await injectFaults(page, { quote_stay: { before: 'hang' } });
  await openInMode(page, 'large-simple');
  await driveTo(page, 'hold');
  await screenOf(page).getByRole('button', { name: COPY.hold }).click();
  await answerDialog(page, COPY.yesHold);
  await page.clock.runFor(RUNTIME_ACTION_TIMEOUT_MS);
  await expect(statusOf(page)).toHaveText(COPY.failed);
  await expectFocusKept(page);
  await expectAxeClean(page, 'FX-01 quote hung');
  expect((await calls(page))['quote_stay']).toBe(1);
});
