/**
 * Product bugs found while building the fault suite, each written as the RIGHT behaviour under test.fail: the spec is
 * green while the bug stands and goes red ("expected to fail, passed") the day it is fixed, which is the cue to remove
 * the flag in tests/fault/support/hotel-flow.ts and the test.fail here. Not skipped, not weakened.
 */
import { expect, test } from '@playwright/test';
import { RECONCILE_FIRST_MS } from '../../packages/core/src/config/thresholds';
import { expectFocusOnScreenHeading } from '../support/focus';
import { COPY, TITLE } from './support/copy';
import { answerDialog, bookAndConfirm, driveTo, expectGuestDetails, expectRoomList, fillVisible, h1Of, holdRoom, LEAN_ROOMS_BUG, openInMode, screenOf, statusOf } from './support/hotel-flow';
import { calls, injectFaults, setFaults } from './support/inject';

test('LEAN-ROOMS: in lean mode, the room chosen from the list is the room the hold dialog is for', async ({ page }) => {
  test.fail(LEAN_ROOMS_BUG, 'shell/intents.ts did not carry the radio choice of an ss-choice-list on Continue');
  await openInMode(page, 'lean');
  // Lean asks the dates, the nights and the guests on one screen, then lists the rooms on a screen that also holds (D-156).
  await fillVisible(page);
  await screenOf(page).getByRole('button', { name: COPY.primary }).click();
  await expectRoomList(page);
  await screenOf(page).getByRole('radio', { name: COPY.roomRadio }).check();
  await screenOf(page).getByRole('button', { name: COPY.hold }).click();
  await expect(page.getByRole('dialog').getByText(/Garden room/)).toBeVisible(); // the dialog names the room that was chosen
  await answerDialog(page, COPY.no);
});

test('RECONCILE-FOUND: when the check finds the booking, the result screen shows it (S-13)', async ({ page, browserName }) => {
  test.fixme(browserName === 'webkit', 'fake clock slows axe in WebKit (B5)');
  await injectFaults(page, { book_room: { after: 'throw' } }); // saved, then the answer was lost
  await openInMode(page, 'large-simple');
  await driveTo(page, 'book');
  await bookAndConfirm(page);
  await page.clock.runFor(RECONCILE_FIRST_MS);
  await expect(h1Of(page)).toHaveText(TITLE.booked);
  await expectFocusOnScreenHeading(page); // flow.md §14: a reconcile result puts focus on the result h1
  await expect(page.getByText(COPY.reference)).toBeVisible();
  await expect(statusOf(page)).not.toHaveText(COPY.checking);
  expect((await calls(page))['book_room']).toBe(1);
});

/**
 * RETRY-READ: a failed read leaves "That did not work. You can try again or go back." on screen, but the button that
 * would try again does nothing: no dialog, no site call. Seen twice (the room search on "Show rooms", the quote on "Hold this
 * room"). Suspected cause, not confirmed: the repeat carries the same idempotency key (flow/store, action queue) and is
 * dropped as a double activation although the first call failed. "Back" works (it re-reads the step).
 */
test('RETRY-READ search: after a failed room search, pressing "Show rooms" again finds the rooms', async ({ page }) => {
  await injectFaults(page, { search_rooms: { before: 'throw' } });
  await openInMode(page, 'large-simple');
  await driveTo(page, 'hold', undefined, undefined, { moveTimeoutMs: 3_000 }).catch(() => undefined);
  await expect(statusOf(page)).toHaveText(COPY.failed);
  await setFaults(page, {}); // the site is back
  await screenOf(page).getByRole('button', { name: COPY.primary }).click();
  await expectRoomList(page);
});

test('RETRY-READ quote: after a failed quote, pressing "Hold this room" again does something', async ({ page }) => {
  await injectFaults(page, { quote_stay: { before: 'throw' } });
  await openInMode(page, 'large-simple');
  await driveTo(page, 'hold');
  await screenOf(page).getByRole('button', { name: COPY.hold }).click();
  await answerDialog(page, COPY.yesHold);
  await expect(statusOf(page)).toHaveText(COPY.failed);
  await setFaults(page, {});
  await screenOf(page).getByRole('button', { name: COPY.hold }).click();
  // The hold stands and only its quote failed: the repeat reads the quote again (no second hold, no second dialog).
  await expectGuestDetails(page);
  expect((await calls(page))['hold_room']).toBe(1);
});

test('RETRY-READ quote via Back: after a failed quote, Back and "Hold this room" lead on to the guest details', async ({ page }) => {
  await injectFaults(page, { quote_stay: { before: 'throw' } });
  await openInMode(page, 'large-simple');
  await driveTo(page, 'hold');
  await screenOf(page).getByRole('button', { name: COPY.hold }).click();
  await answerDialog(page, COPY.yesHold);
  await expect(statusOf(page)).toHaveText(COPY.failed);
  await setFaults(page, {});
  await screenOf(page).getByRole('button', { name: COPY.back }).click();
  await expect(h1Of(page)).toHaveText(TITLE.room);
  await expect(h1Of(page)).toBeFocused(); // the room's screen is replaced once its audit is done; a press before that is dropped as stale (D-115)
  await holdRoom(page);
});
