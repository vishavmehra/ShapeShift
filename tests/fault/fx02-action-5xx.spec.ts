/**
 * FX-02 a site action answers 5xx (docs/bugs.md §4B `book_error`; flow.md S-12). The hotel's backend is in the page, so
 * the 5xx is a throw before the call did anything (tests/fault/support/inject.ts). The runtime reports every failed call
 * as "unknown" and the port maps a failed read to a plain error; what the VISITOR is told differs by the step:
 *
 *   room search (a read, on Show rooms)  "That did not work. You can try again or go back."; the guests screen stays and focus
 *                                       stays on the button (pressing it again does nothing: known-bugs.spec.ts, RETRY-READ)
 *   quote (a read, after the hold)       "That did not work. You can try again or go back."; the hold stands (the visitor
 *                                       cannot go on from here: known-bugs.spec.ts, RETRY-READ)
 *   hold (a write)                       "We could not check. Please contact the site."; no hold was made
 * Backend: the stores hold what is stated below; the call counts say nothing was run twice. No request to /llm/*.
 * The irreversible booking's 5xx is FX-03.
 */
import { expect, test } from '@playwright/test';
import { expectAxeClean } from '../support/a11y';
import { COPY, TITLE } from './support/copy';
import {
  answerDialog, counts, driveTo, expectFocusKept, h1Of, openInMode, screenOf, statusOf, watchModel,
} from './support/hotel-flow';
import { calls, injectFaults } from './support/inject';

const MODE = 'large-simple';

test('FX-02 search_rooms 5xx: a plain error on the guests screen, nothing held, the visitor stays where they were', async ({ page }) => {
  const model = watchModel(page);
  await injectFaults(page, { search_rooms: { before: 'throw', message: 'simulated: 503' } });
  await openInMode(page, MODE);
  const search = await driveTo(page, 'hold', undefined, undefined, { moveTimeoutMs: 3_000 }).then(() => 'reached', () => 'stuck'); // the rooms never come
  expect(search).toBe('stuck');
  await expect(h1Of(page)).toHaveText(TITLE.guests); // still on the guests screen: nothing was lost
  await expect(statusOf(page)).toHaveText(COPY.failed);
  await expectFocusKept(page);
  await expect(page.getByText('simulated')).toHaveCount(0); // the error's own text never reaches the visitor
  await expectAxeClean(page, 'FX-02 search 5xx');
  expect(await counts(page)).toEqual({ holds: 0, bookings: 0 });
  expect((await calls(page))['search_rooms']).toBe(1);
  expect(model.paths()).toEqual([]);
});

test('FX-02 quote_stay 5xx: a plain error after the hold; the hold stands, one call, nothing booked', async ({ page }) => {
  const model = watchModel(page);
  await injectFaults(page, { quote_stay: { before: 'throw', message: 'simulated: 503' } });
  await openInMode(page, MODE);
  await driveTo(page, 'hold');
  await screenOf(page).getByRole('button', { name: COPY.hold }).click();
  await answerDialog(page, COPY.yesHold);
  await expect(statusOf(page)).toHaveText(COPY.failed);
  await expectFocusKept(page);
  await expectAxeClean(page, 'FX-02 quote 5xx');
  await expect(page.getByText('simulated')).toHaveCount(0); // the error's own text never reaches the visitor
  expect(await counts(page)).toEqual({ holds: 1, bookings: 0 }); // the hold was made and stands
  expect((await calls(page))['quote_stay']).toBe(1);
  expect((await calls(page))['book_room']).toBeUndefined();
  expect(model.paths()).toEqual([]);
});

test('FX-02 hold_room 5xx: "could not check", no hold was made, nothing else ran', async ({ page }) => {
  const model = watchModel(page);
  await injectFaults(page, { hold_room: { before: 'throw', message: 'simulated: 503' } });
  await openInMode(page, MODE);
  await driveTo(page, 'hold');
  await screenOf(page).getByRole('button', { name: COPY.hold }).click();
  await answerDialog(page, COPY.yesHold);
  await expect(statusOf(page)).toHaveText(COPY.stillUnknown);
  await expectFocusKept(page);
  await expect(screenOf(page).getByRole('button', { name: COPY.hold })).toBeEnabled(); // the visitor may try again
  await expectAxeClean(page, 'FX-02 hold 5xx');
  expect(await counts(page)).toEqual({ holds: 0, bookings: 0 });
  expect(await calls(page)).toMatchObject({ hold_room: 1 });
  expect((await calls(page))['quote_stay']).toBeUndefined(); // no quote for a hold that was never made
  expect(model.paths()).toEqual([]);
});
