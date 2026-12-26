/**
 * FX-03 the connection drops during the irreversible booking (docs/bugs.md §4B `book_unknown`; flow.md S-12, S-13; R3).
 * The answer never arrives, so the outcome is UNKNOWN. The page must reconcile with the read (find_booking) and must
 * never run `book_room` again. Two ways the drop can fall:
 *   before the commit  nothing was saved: the 3 s read and the 15 s read find nothing, "It did not go through."
 *   after the commit   the booking is saved and only the answer was lost: still exactly ONE booking, and one call
 * gate-reconcile.spec.ts (e2e) covers the three verdicts in all modes through a storage fault; this spec adds the call
 * count (the runtime's "never retry", measured at the site's execute), the focus, and the dialog count. What the visitor
 * sees on a FOUND check is in known-bugs.spec.ts (RECONCILE-FOUND). Model: no request to /llm/*.
 */
import { expect, test } from '@playwright/test';
import { RECONCILE_FIRST_MS, RECONCILE_SECOND_MS } from '../../packages/core/src/config/thresholds';
import { expectAxeClean } from '../support/a11y';
import { countDialogOpens, dialogOpens } from '../support/assistant';
import { COPY, TITLE } from './support/copy';
import {
  bookAndConfirm, counts, driveTo, expectFocusKept, h1Of, MODES, openInMode, statusOf, waitsOnLeanRooms, watchModel,
} from './support/hotel-flow';
import { calls, injectFaults } from './support/inject';

const DROPPED = 'Failed to fetch'; // what a browser's fetch throws when the connection drops

for (const mode of MODES) {
  test(`FX-03 ${mode}: dropped before the commit: checked twice, "did not go through", one call, no booking`, async ({ page, browserName }) => {
    test.fixme(browserName === 'webkit', 'fake clock slows axe in WebKit (B5)');
    waitsOnLeanRooms(mode);
    const model = watchModel(page);
    await countDialogOpens(page);
    await injectFaults(page, { book_room: { before: 'throw', message: DROPPED } });
    await openInMode(page, mode);
    await driveTo(page, 'book');
    const before = await dialogOpens(page);
    await bookAndConfirm(page);

    await expect(statusOf(page)).toHaveText(COPY.checking);
    await expectAxeClean(page, `FX-03 ${mode}: checking`);
    await page.clock.runFor(RECONCILE_FIRST_MS);
    await expect.poll(async () => (await calls(page))['find_booking'] ?? 0).toBe(1);
    await expect(statusOf(page)).toHaveText(COPY.checking); // no verdict after one read
    await page.clock.runFor(RECONCILE_SECOND_MS - RECONCILE_FIRST_MS);
    await expect(statusOf(page)).toHaveText(COPY.notThrough);
    await expect(h1Of(page)).toHaveText(TITLE.review);
    await expectFocusKept(page);
    await expectAxeClean(page, `FX-03 ${mode}: did not go through`);
    await expect(page.getByText(DROPPED)).toHaveCount(0); // the error's own text stays off the screen

    expect(await calls(page)).toMatchObject({ book_room: 1, find_booking: 2 });
    expect(await counts(page)).toEqual({ holds: 1, bookings: 0 });
    expect(await dialogOpens(page) - before, 'one dialog for the booking').toBe(1);
    expect(model.paths()).toEqual([]);
  });
}

test('FX-03 large-simple: dropped after the commit: the page checks, books nothing more, and the one booking stands', async ({ page, browserName }) => {
  test.fixme(browserName === 'webkit', 'fake clock slows axe in WebKit (B5)');
  const model = watchModel(page);
  await injectFaults(page, { book_room: { after: 'throw', message: DROPPED } });
  await openInMode(page, 'large-simple');
  await driveTo(page, 'book');
  await bookAndConfirm(page);
  await expect(statusOf(page)).toHaveText(COPY.checking);
  await page.clock.runFor(RECONCILE_FIRST_MS);
  await expect.poll(async () => (await calls(page))['find_booking'] ?? 0).toBe(1); // the first read found it: no second read
  await page.clock.runFor(RECONCILE_SECOND_MS); // time passes; nothing may run again
  expect(await calls(page)).toMatchObject({ book_room: 1, find_booking: 1 });
  expect(await counts(page)).toEqual({ holds: 1, bookings: 1 });
  await expect(page.getByRole('dialog')).toHaveCount(0); // no second dialog
  expect(model.paths()).toEqual([]);
});
