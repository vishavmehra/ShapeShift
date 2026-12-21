/**
 * gate (docs/flow.md S-10 to S-12; scratchpad/wave3-gate.txt G8): one full hotel booking in each of
 * the three modes, with zero requests to the model proxy. Every screen is checked on arrival: h1 has
 * focus (flow.md §14) and axe finds nothing. Decline and Esc at each of the two dialogs leave nothing
 * held or booked and put focus back on the control that opened them.
 *
 * ALL TESTS ARE test.fixme until the pieces they drive exist: G3 (hotel page loads the engine and
 * shows a mode chooser, sites/hotel/shapeshift-spec.json), G6 (boot composes the flow, ports and
 * render) and G7 (the browser bundle, sites/hotel/shapeshift/shapeshift.js, is the real engine).
 * Set LANDED = true when they do; the steps below then run unchanged. Values to settle at that
 * moment sit in tests/support/gate.ts (CHOOSER, TITLE, BUTTON); the specs themselves hold none.
 * S-13 (unknown outcome, reconcile) is in gate-reconcile.spec.ts.
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { countDialogOpens, dialogOpens } from '../support/assistant';
import {
  answerDialog, BUTTON, driveTo, MODES, openInMode, storeCounts, TITLE, watchModel,
} from '../support/gate';
import type { Mode } from '../support/gate';
import { STAY } from '../support/hotel';

const LANDED = false;
const WAITING_ON = 'G3 hotel mode chooser, G6 boot, G7 browser bundle (scratchpad/wave3-gate.txt)';

type Body = (args: { page: Page }) => Promise<void>;
function gated(title: string, body: Body): void {
  if (LANDED) test(title, body);
  else test.fixme(title, { annotation: { type: 'waiting-on', description: WAITING_ON } }, body);
}

for (const mode of MODES) {
  test.describe(`${mode}`, () => {
    async function start(page: Page, as: Mode = mode): Promise<{ modelCalls: () => number }> {
      const model = watchModel(page);
      await countDialogOpens(page);
      await openInMode(page, as);
      return { modelCalls: model.calls };
    }

    gated('S-10 to S-12: search, choose, hold, details, review, book, result; no model call', async ({ page }) => {
      const { modelCalls } = await start(page);
      const seen = await driveTo(page, 'result');

      // The screens a booking must pass through, in order; lean may merge several questions into one screen.
      const titles = [TITLE.dates, TITLE.rooms, TITLE.room, TITLE.details, TITLE.review, TITLE.booked];
      let from = 0;
      for (const title of titles) {
        const at = seen.findIndex((s, i) => i >= from && title.test(s));
        expect(at, `screen ${String(title)} in ${seen.join(' > ')}`).toBeGreaterThanOrEqual(from);
        from = at + 1;
      }

      // The result: the reference, and the booking exists once; the hold was made once.
      await expect(page.getByText(/SB-\d{4}/)).toBeVisible();
      expect(await storeCounts(page)).toEqual({ holds: 1, bookings: 1 });
      expect(await dialogOpens(page), 'one dialog for the hold and one for the booking, no more (D-47)').toBe(2);
      expect(modelCalls(), 'requests to the model proxy').toBe(0);
    });

    for (const [how, press] of [
      ['"No"', (page: Page) => answerDialog(page, /^(No, go back|No|Not now|Don't hold)$/)],
      ['Esc', async (page: Page) => { await expect(page.getByRole('dialog')).toBeVisible(); await page.keyboard.press('Escape'); }],
    ] as const) {
      gated(`S-11: ${how} at the hold dialog holds nothing; focus returns to "Hold"`, async ({ page }) => {
        const { modelCalls } = await start(page);
        await driveTo(page, 'hold');
        const hold = page.getByRole('button', { name: BUTTON.hold });
        await hold.click();
        await press(page);
        await expect(page.getByRole('dialog')).toBeHidden();
        await expect(hold).toBeFocused(); // flow.md §14: a dialog that closes returns focus to its opener
        await expect(page.getByRole('heading', { level: 1, name: TITLE.room })).toBeVisible(); // stays on the room step
        expect(await storeCounts(page)).toEqual({ holds: 0, bookings: 0 });
        expect(modelCalls()).toBe(0);
      });

      gated(`S-12b: ${how} at the booking dialog books nothing; back on the review with focus on "Book"`, async ({ page }) => {
        const { modelCalls } = await start(page);
        await driveTo(page, 'book');
        const book = page.getByRole('button', { name: BUTTON.book });
        await book.click();
        await press(page);
        await expect(page.getByRole('dialog')).toBeHidden();
        await expect(book).toBeFocused();
        await expect(page.getByRole('heading', { level: 1, name: TITLE.review })).toBeVisible();
        expect(await storeCounts(page)).toEqual({ holds: 1, bookings: 0 }); // the hold stands; nothing was booked
        expect(modelCalls()).toBe(0);
      });
    }
  });
}

test.describe('lean', () => {
  gated('S-12d: a double activation of "Book" opens one dialog and books once', async ({ page }) => {
    await countDialogOpens(page);
    await openInMode(page, 'lean');
    await driveTo(page, 'book');
    const holdOpens = await dialogOpens(page);
    await page.getByRole('button', { name: BUTTON.book }).dblclick(); // the second activation reuses the first's idempotency key
    await answerDialog(page, BUTTON.yes);
    await expect(page.getByRole('heading', { level: 1, name: TITLE.booked })).toBeVisible();
    expect(await dialogOpens(page) - holdOpens, 'dialogs for the booking').toBe(1);
    expect(await storeCounts(page)).toEqual({ holds: 1, bookings: 1 });
  });

  gated('S-12: the review shows the stay, the total and the cancellation term (I8)', async ({ page }) => {
    await openInMode(page, 'lean');
    await driveTo(page, 'book');
    // The review shows what the booking will be: dates, guests, total and the cancellation term (I8).
    await expect(page.getByText(/2027/)).toBeVisible();
    await expect(page.getByText(new RegExp(`${STAY.nights} nights`))).toBeVisible();
    await expect(page.getByText(/₹9,000/)).toBeVisible();
    await expect(page.getByText(/Non-refundable/i)).toBeVisible();
  });
});
