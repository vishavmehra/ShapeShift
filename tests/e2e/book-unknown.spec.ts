/**
 * B-129 (W2-07), the screen after "We could not check" (flow.md S-13, R3): the read that settles the booking has itself failed.
 * No second booking may be written, so a Book button that is still on the screen and enabled is a dead end: it does nothing and
 * says nothing. This is the target for the product fix; until it lands these tests are red on purpose.
 *   1  there is no enabled Book button on the screen; if one is shown it is disabled and says why (accessible description)
 *   2  the screen offers a way forward inside the shaped screen: a "check again" button or a link to find the booking
 *      (the B-129 decision is open, so either passes; the page header's own "Find a booking" link does not count: it is outside the screen)
 *   3  using that way forward never opens a booking dialog, never writes a booking and never asks a model (R2, R3)
 * Time is real (the 3 s and 15 s reads), so each test takes about 20 s. The fault is tests/support/gate.ts loseTheAnswer 'unreadable'.
 */
import { expect, test } from '@playwright/test';
import { dialogOpens } from '../support/assistant';
import { expectAxeClean } from '../support/a11y';
import { BUTTON, MODES, RECONCILE_SECOND_MS, STILL_UNKNOWN, surface } from '../support/gate';
import { bookAndLoseTheAnswer } from '../support/reconcile';

const SLACK_MS = 2_000;
const CHECK_AGAIN = /check again|try again|check now/i;
const FIND_BOOKING = /find (your |a |the )?booking/i;

for (const mode of MODES) {
  test.describe(`${mode}: after "We could not check"`, () => {
    test('Book is not an enabled button; a disabled one says why', async ({ page }) => {
      test.slow();
      await bookAndLoseTheAnswer(page, mode, 'unreadable');
      await expect(page.getByText(STILL_UNKNOWN)).toBeVisible({ timeout: RECONCILE_SECOND_MS + SLACK_MS });
      await expect(surface(page).getByRole('button', { name: BUTTON.book, disabled: false }), 'no enabled Book button while the outcome is unknown').toHaveCount(0);
      const book = surface(page).getByRole('button', { name: BUTTON.book });
      if ((await book.count()) > 0) {
        await expect(book).toBeDisabled();
        await expect(book, 'a Book button that stays says why it does nothing').toHaveAccessibleDescription(/\S/);
      }
      await expectAxeClean(page, `book-unknown: ${mode}`);
    });

    test('the screen offers a way forward, and using it writes nothing', async ({ page }) => {
      test.slow();
      const { modelCalls, bookingWrites } = await bookAndLoseTheAnswer(page, mode, 'unreadable');
      await expect(page.getByText(STILL_UNKNOWN)).toBeVisible({ timeout: RECONCILE_SECOND_MS + SLACK_MS });
      const again = surface(page).getByRole('button', { name: CHECK_AGAIN });
      const find = surface(page).getByRole('link', { name: FIND_BOOKING });
      expect((await again.count()) + (await find.count()), 'a "check again" button or a link to find the booking is on the screen').toBeGreaterThan(0);
      const opens = await dialogOpens(page);
      const writes = await bookingWrites();
      if ((await again.count()) > 0) {
        await again.first().click();
        await page.waitForTimeout(1_500);
      } else {
        await expect(find.first(), 'the link goes to the page where a booking is looked up').toHaveAttribute('href', /find-booking/);
      }
      expect(await dialogOpens(page), 'no booking dialog from the way forward').toBe(opens);
      expect(await bookingWrites(), 'no booking written by the way forward (R3)').toBe(writes);
      expect(modelCalls(), 'no model call (R2)').toBe(0);
    });
  });
}
