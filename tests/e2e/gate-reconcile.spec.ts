/**
 * gate (docs/flow.md S-13): the booking call comes back "unknown". The page never runs book_room again
 * by itself (R3). It says it is checking, reads once after 3 s (find_booking) and, if the booking is not there,
 * once more at 15 s. Found: the result screen. Not found: "It did not go through", back to the review.
 * The check itself failing: "We could not check", and still no second booking.
 *
 * The fault is injected at the hotel's demo store (tests/support/gate.ts loseTheAnswer): the real
 * actions run, the real runtime reports status "unknown", the real reconcile reads follow. Real time
 * is used for the waits (the clock is installed, not frozen), so these tests take up to 18 s.
 *
 * The flow is the hotel's hold, quote, guest details, review, book (see gate.spec.ts), in all three
 * modes, with zero requests to /llm/* through the fault and the checks.
 *   found (first read)     T-373, T-418: saved, answer lost, found at 3 s (D-160 landed: the result screen shows the booking)
 *   found (second read)    saved late: the 3 s read finds nothing, the 15 s read finds it
 *   not found              nothing saved: two empty reads, then the review; focus on its h1 (flow.md §14 "Reconcile result")
 *   not found, then again  after a resolved "not found" the visitor may book again, and is asked again (R3)
 *   cannot check           the read fails: it says so; pressing Book again opens no dialog and writes no booking
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { dialogOpens } from '../support/assistant';
import {
  answerDialog, BUTTON, bookNow, CHECKING, MODES, NOT_THROUGH,
  RECONCILE_FIRST_MS, RECONCILE_SECOND_MS, STILL_UNKNOWN, storeCounts, surface, TITLE,
} from '../support/gate';
import { expectAxeClean } from '../support/a11y';
import { expectFocusOnScreenHeading } from '../support/focus';
import { bookAndLoseTheAnswer } from '../support/reconcile';

const SLACK_MS = 2_000;

/** A review split into parts (one-step) comes back at its first part: walk on to the part that has the Book button. */
async function onToBook(page: Page): Promise<void> {
  const book = surface(page).getByRole('button', { name: BUTTON.book });
  const part = surface(page).getByText(/^Part \d+ of \d+$/);
  for (let n = 0; n < 5 && (await book.count()) === 0; n += 1) {
    const here = (await part.first().textContent()) ?? '';
    await surface(page).getByRole('button', { name: BUTTON.primary }).click();
    await expect(part.first()).not.toHaveText(here);
  }
}

for (const mode of MODES) {
  test.describe(`${mode}`, () => {
    test('S-13 found: the booking was saved, the answer lost; the first check (3 s) finds it', async ({ page }) => {
      test.slow();
      const { modelCalls, modelPaths } = await bookAndLoseTheAnswer(page, mode, 'committed');
      await expect(page.getByText(CHECKING)).toBeVisible();
      await expect(page.getByRole('heading', { level: 1, name: TITLE.booked }))
        .toBeVisible({ timeout: RECONCILE_FIRST_MS + SLACK_MS });
      await expectFocusOnScreenHeading(page); // flow.md §14: a reconcile result moves focus to the result h1
      await expectAxeClean(page, `gate: reconciled, ${mode}`);
      await expect(page.getByText(/SB-\d{4}/)).toBeVisible();
      expect(await storeCounts(page)).toEqual({ holds: 1, bookings: 1 }); // never booked twice (R3)
      expect(modelPaths(), 'requests to /llm/*').toEqual([]);
      expect(modelCalls()).toBe(0);
    });

    test('S-13 found at the second read: saved after the 3 s check; the page keeps saying it is checking until 15 s', async ({ page }) => {
      test.slow();
      const { modelCalls, bookingWrites } = await bookAndLoseTheAnswer(page, mode, 'saved-late');
      await expect(page.getByText(CHECKING)).toBeVisible();
      await page.waitForTimeout(RECONCILE_FIRST_MS + 1_000); // the first read has found nothing
      await expect(page.getByText(CHECKING), 'no verdict after one empty read').toBeVisible();
      await expect(page.getByRole('heading', { level: 1, name: TITLE.booked })).toHaveCount(0);
      await expect(page.getByRole('heading', { level: 1, name: TITLE.booked })).toBeVisible({ timeout: RECONCILE_SECOND_MS });
      await expectFocusOnScreenHeading(page);
      await expectAxeClean(page, `gate: reconciled at the second read, ${mode}`);
      expect(await storeCounts(page)).toEqual({ holds: 1, bookings: 1 });
      expect(await bookingWrites(), 'one booking attempt: nothing ran book_room a second time (R3)').toBe(1);
      expect(modelCalls()).toBe(0);
    });

    test('S-13 not found: nothing saved; the checks at 3 s and 15 s find nothing; back to the review', async ({ page }) => {
      test.slow();
      const { modelCalls } = await bookAndLoseTheAnswer(page, mode, 'not-committed');
      await expect(page.getByText(CHECKING)).toBeVisible();
      // Between the two reads the page keeps saying it is checking: no verdict before 15 s.
      await page.waitForTimeout(RECONCILE_FIRST_MS + 1_000);
      await expect(page.getByText(CHECKING)).toBeVisible();
      await expect(page.getByText(NOT_THROUGH)).toBeVisible({ timeout: RECONCILE_SECOND_MS });
      await expect(page.getByRole('heading', { level: 1, name: TITLE.review })).toBeVisible();
      expect(await storeCounts(page)).toEqual({ holds: 1, bookings: 0 });
      expect(modelCalls()).toBe(0);
      await expectAxeClean(page, `gate: did not go through, ${mode}`);
      // flow.md §14: "Reconcile result | Result h1". Soft, so the facts above are reported even while focus is wrong.
      await expect.soft(page.getByRole('heading', { level: 1 }), 'focus moves to the review\'s h1 when the result comes').toBeFocused();
    });

    test('S-13 not found, then the visitor books again: the booking dialog is asked again, and the booking is made', async ({ page }) => {
      test.slow();
      const { bookingWrites } = await bookAndLoseTheAnswer(page, mode, 'not-committed');
      await expect(page.getByText(NOT_THROUGH)).toBeVisible({ timeout: RECONCILE_FIRST_MS + RECONCILE_SECOND_MS + SLACK_MS });
      const opens = await dialogOpens(page);
      await onToBook(page);
      await bookNow(page); // one-step: the teach-back first; the dialog is open
      expect(await dialogOpens(page), 'a second irreversible action is confirmed again (R3)').toBe(opens + 1);
      await answerDialog(page, BUTTON.yes);
      await expect(page.getByRole('heading', { level: 1, name: TITLE.booked })).toBeVisible({ timeout: 20_000 });
      expect(await storeCounts(page)).toEqual({ holds: 1, bookings: 1 });
      expect(await bookingWrites(), 'the lost attempt and the new one').toBe(2);
    });

    test('S-13 cannot check: the read fails; the page says so; pressing Book again asks nothing and writes nothing', async ({ page }) => {
      test.slow();
      const { modelCalls, bookingWrites } = await bookAndLoseTheAnswer(page, mode, 'unreadable');
      await expect(page.getByText(STILL_UNKNOWN)).toBeVisible({ timeout: RECONCILE_SECOND_MS + SLACK_MS });
      await expectAxeClean(page, `gate: could not check, ${mode}`);
      const opens = await dialogOpens(page);
      const writes = await bookingWrites();
      const book = surface(page).getByRole('button', { name: BUTTON.book });
      if ((await book.count()) > 0) { // the button may stay (the reducer refuses every write while an outcome is unknown, technical-doc §4.2 rule 7)
        await book.focus();
        await page.keyboard.press('Enter');
        await page.waitForTimeout(1_500);
      }
      expect(await dialogOpens(page), 'no second booking dialog while the outcome is unknown').toBe(opens);
      expect(await bookingWrites(), 'no second booking attempt (R3)').toBe(writes);
      await expect(page.getByText(STILL_UNKNOWN)).toBeVisible();
      expect(modelCalls()).toBe(0);
    });
  });
}
