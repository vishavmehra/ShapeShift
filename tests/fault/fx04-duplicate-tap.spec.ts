/**
 * FX-04 a duplicate tap (flow.md S-12 "double activation", D-115, the action queue's idempotency key). Two activations of
 * the same control, a double click or a double Enter, must have exactly one effect: one dialog, one site call, one record.
 * Measured at the site's execute (inject.ts calls) and in the hotel's store, not on the screen alone.
 *
 *   Hold this room x2        one dialog, `hold_room` once, one hold
 *   Book this room x2        one dialog, `book_room` once, one booking (all modes; gate.spec S-12d is lean only)
 *   "Yes" in the dialog x2   the second tap lands on whatever lies under the closed dialog: still one booking, one call
 *   Continue on the details  advances one screen, not two; `quote_stay` ran once
 * No request to /llm/*.
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { countDialogOpens, dialogOpens } from '../support/assistant';
import { COPY, TITLE } from './support/copy';
import {
  answerDialog, answerTeachBack, counts, dialogArmed, driveTo, h1Of, holdRoom, MODES, openInMode, pressBook, screenOf, waitsOnLeanRooms, watchModel,
} from './support/hotel-flow';
import { calls, injectFaults } from './support/inject';

async function open(page: Page, mode: (typeof MODES)[number]): Promise<{ paths: () => string[] }> {
  const model = watchModel(page);
  await countDialogOpens(page);
  await injectFaults(page); // no fault: the wrapper only counts
  await openInMode(page, mode);
  return model;
}

for (const mode of MODES) {
  test(`FX-04 ${mode}: a double tap on "Hold this room" opens one dialog and holds once`, async ({ page }) => {
    waitsOnLeanRooms(mode);
    const model = await open(page, mode);
    await driveTo(page, 'hold');
    const before = await dialogOpens(page);
    await holdRoom(page, { twice: true, headingFocused: false }); // the second tap lands on the open dialog, which may take focus off its heading
    expect(await dialogOpens(page) - before).toBe(1);
    expect((await calls(page))['hold_room']).toBe(1);
    expect(await counts(page)).toEqual({ holds: 1, bookings: 0 });
    expect(model.paths()).toEqual([]);
  });

  test(`FX-04 ${mode}: a double tap on "Book this room" opens one dialog and books once`, async ({ page }) => {
    waitsOnLeanRooms(mode);
    const model = await open(page, mode);
    await driveTo(page, 'book');
    const before = await dialogOpens(page);
    await screenOf(page).getByRole('button', { name: COPY.book }).dblclick();
    await answerTeachBack(page); // one-step asks the nights first (S-12): the second tap lands on that question, which is refused, not queued
    await answerDialog(page, COPY.yesBook, { headingFocused: false });
    await expect(h1Of(page)).toHaveText(TITLE.booked);
    expect(await dialogOpens(page) - before).toBe(1);
    expect((await calls(page))['book_room']).toBe(1);
    expect(await counts(page)).toEqual({ holds: 1, bookings: 1 });
    await expect(page.getByText(COPY.reference)).toBeVisible();
    expect(model.paths()).toEqual([]);
  });
}

test('FX-04 large-simple: a double tap on "Yes" in the booking dialog books once', async ({ page }) => {
  const model = await open(page, 'large-simple');
  await driveTo(page, 'book');
  const before = await dialogOpens(page);
  const box = await pressBook(page);
  await dialogArmed(page); // the buttons ignore presses in the first DIALOG_ARM_MS (NEW-16)
  await box.getByRole('button', { name: COPY.yesBook }).dblclick(); // the second tap lands under the closing dialog
  await expect(h1Of(page)).toHaveText(TITLE.booked);
  expect(await dialogOpens(page) - before, 'no second dialog from the stray tap').toBe(1);
  expect((await calls(page))['book_room']).toBe(1);
  expect(await counts(page)).toEqual({ holds: 1, bookings: 1 });
  expect(model.paths()).toEqual([]);
});

test('FX-04 large-simple: a double Enter on "Book this room" opens one dialog and books once', async ({ page }) => {
  await open(page, 'large-simple');
  await driveTo(page, 'book');
  const before = await dialogOpens(page);
  const book = screenOf(page).getByRole('button', { name: COPY.book });
  await book.focus();
  await book.press('Enter');
  await book.press('Enter');
  await answerDialog(page, COPY.yesBook);
  await expect(h1Of(page)).toHaveText(TITLE.booked);
  expect(await dialogOpens(page) - before).toBe(1);
  expect(await counts(page)).toEqual({ holds: 1, bookings: 1 });
  expect((await calls(page))['book_room']).toBe(1);
});

test('FX-04 large-simple: a double Continue on the guest details advances one screen', async ({ page }) => {
  await open(page, 'large-simple');
  await driveTo(page, 'details');
  const screen = screenOf(page);
  await screen.getByRole('textbox', { name: /name/i }).fill('Asha Verma');
  await screen.getByRole('textbox', { name: /email/i }).fill('asha@example.com');
  await screen.getByRole('button', { name: COPY.primary }).dblclick();
  await expect(h1Of(page)).toHaveText(TITLE.review);
  await expect(page.getByRole('heading', { level: 2, name: COPY.problemHeading })).toHaveCount(0); // no error from the stray second tap
  expect((await calls(page))['quote_stay']).toBe(1);
  expect(await counts(page)).toEqual({ holds: 1, bookings: 0 });
});

// NEW-16, the commit dialog's arming window (DIALOG_ARM_MS = 500): a double tap on "Book this room" must never commit and never
// decline. The second tap, or a tremor, lands on the dialog's own buttons in its first moments; both are ignored, not queued.
for (const mode of ['large-simple', 'one-step'] as const) {
  test(`FX-04 ${mode}: a double tap on "Book this room" never commits and never declines (arming window)`, async ({ page }) => {
    const model = await open(page, mode);
    await driveTo(page, 'book');
    const before = await dialogOpens(page);
    // A stray tap on No and then Yes in the first instant the dialog exists (a MutationObserver runs before any frame), whatever the machine's speed.
    await page.evaluate(() => {
      const w = window as unknown as { __stray: number };
      w.__stray = 0;
      new MutationObserver((_records, observer) => {
        const dialog = document.querySelector('ss-dialog-presenter dialog[open]');
        if (dialog === null) return;
        observer.disconnect();
        for (const button of dialog.querySelectorAll<HTMLElement>('.ss-dialog-actions ss-button')) {
          button.click();
          w.__stray += 1;
        }
      }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['open'] });
    });
    await screenOf(page).getByRole('button', { name: COPY.book }).dblclick();
    await answerTeachBack(page); // one-step asks the nights first (S-12); the dialog opens after it
    const box = page.getByRole('dialog');
    await expect(box).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { __stray: number }).__stray)).toBe(2); // both buttons were pressed early
    await dialogArmed(page);
    await expect(box).toBeVisible(); // not declined: the dialog is still waiting for the visitor
    expect(await counts(page)).toEqual({ holds: 1, bookings: 0 }); // not committed
    expect((await calls(page))['book_room'] ?? 0).toBe(0);
    expect(await dialogOpens(page) - before).toBe(1);
    await answerDialog(page, COPY.yesBook, { headingFocused: false }); // the visitor's own press, once armed
    await expect(h1Of(page)).toHaveText(TITLE.booked);
    expect((await calls(page))['book_room']).toBe(1);
    expect(await counts(page)).toEqual({ holds: 1, bookings: 1 });
    expect(model.paths()).toEqual([]);
  });
}
