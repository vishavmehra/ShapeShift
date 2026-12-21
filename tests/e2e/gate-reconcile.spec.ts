/**
 * gate (docs/flow.md S-13): the booking call comes back "unknown". The page never runs book_room again
 * (R3). It says it is checking, reads once after 3 s (find_booking) and, if the booking is not there,
 * once more at 15 s. Found: the result screen. Not found: "It did not go through", back to the review.
 * The check itself failing: "We could not check", and still no second booking.
 *
 * The fault is injected at the hotel's demo store (tests/support/gate.ts loseTheAnswer): the real
 * actions run, the real runtime reports status "unknown", the real reconcile reads follow. Real time
 * is used for the waits (the clock is installed, not frozen), so these tests take up to 18 s.
 *
 * ALL TESTS ARE test.fixme until G3, G6 and G7 land (see gate.spec.ts). Set LANDED = true then.
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { countDialogOpens } from '../support/assistant';
import {
  BUTTON, CHECKING, driveTo, loseTheAnswer, MODES, NOT_THROUGH, openInMode, RECONCILE_FIRST_MS,
  RECONCILE_SECOND_MS, STILL_UNKNOWN, storeCounts, TITLE, watchModel, answerDialog,
} from '../support/gate';
import { expectAxeClean } from '../support/a11y';
import { expectFocusOnScreenHeading } from '../support/focus';

const LANDED = false;
const WAITING_ON = 'G3 hotel mode chooser, G6 boot, G7 browser bundle (scratchpad/wave3-gate.txt)';
const SLACK_MS = 2_000;

type Body = (args: { page: Page }) => Promise<void>;
function gated(title: string, body: Body): void {
  if (LANDED) test(title, body);
  else test.fixme(title, { annotation: { type: 'waiting-on', description: WAITING_ON } }, body);
}

/** Open, fail the booking answer as asked, drive to the review and press Book then Yes. */
async function bookAndLoseTheAnswer(
  page: Page, mode: (typeof MODES)[number], fault: Parameters<typeof loseTheAnswer>[1],
): Promise<{ modelCalls: () => number }> {
  const model = watchModel(page);
  await countDialogOpens(page);
  await loseTheAnswer(page, fault);
  await openInMode(page, mode);
  await driveTo(page, 'book');
  await page.getByRole('button', { name: BUTTON.book }).click();
  await answerDialog(page, BUTTON.yes);
  return { modelCalls: model.calls };
}

for (const mode of MODES) {
  test.describe(`${mode}`, () => {
    gated('S-13 found: the booking was saved, the answer lost; the first check (3 s) finds it', async ({ page }) => {
      test.slow();
      const { modelCalls } = await bookAndLoseTheAnswer(page, mode, 'committed');
      await expect(page.getByText(CHECKING)).toBeVisible();
      await expect(page.getByRole('heading', { level: 1, name: TITLE.booked }))
        .toBeVisible({ timeout: RECONCILE_FIRST_MS + SLACK_MS });
      await expectFocusOnScreenHeading(page); // flow.md §14: a reconcile result moves focus to the result h1
      await expectAxeClean(page, `gate: reconciled, ${mode}`);
      await expect(page.getByText(/SB-\d{4}/)).toBeVisible();
      expect(await storeCounts(page)).toEqual({ holds: 1, bookings: 1 }); // never booked twice (R3)
      expect(modelCalls()).toBe(0);
    });
  });
}

test.describe('lean', () => {
  gated('S-13 not found: nothing saved; the checks at 3 s and 15 s find nothing; back to the review', async ({ page }) => {
    test.slow();
    const { modelCalls } = await bookAndLoseTheAnswer(page, 'lean', 'not-committed');
    await expect(page.getByText(CHECKING)).toBeVisible();
    // Between the two reads the page keeps saying it is checking: no verdict before 15 s.
    await page.waitForTimeout(RECONCILE_FIRST_MS + 1_000);
    await expect(page.getByText(CHECKING)).toBeVisible();
    await expect(page.getByText(NOT_THROUGH)).toBeVisible({ timeout: RECONCILE_SECOND_MS });
    await expect(page.getByRole('heading', { level: 1, name: TITLE.review })).toBeVisible();
    await expectFocusOnScreenHeading(page);
    await expectAxeClean(page, 'gate: did not go through');
    expect(await storeCounts(page)).toEqual({ holds: 1, bookings: 0 });
    expect(modelCalls()).toBe(0);
  });

  gated('S-13 cannot check: the read fails; the page says so and offers no second booking', async ({ page }) => {
    test.slow();
    const { modelCalls } = await bookAndLoseTheAnswer(page, 'lean', 'unreadable');
    await expect(page.getByText(STILL_UNKNOWN)).toBeVisible({ timeout: RECONCILE_SECOND_MS + SLACK_MS });
    await expect(page.getByRole('button', { name: BUTTON.book })).toHaveCount(0); // no way to book again from here
    await expectAxeClean(page, 'gate: could not check');
    expect(modelCalls()).toBe(0);
  });
});
