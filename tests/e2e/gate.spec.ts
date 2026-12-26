/**
 * gate (docs/flow.md S-10 to S-12; scratchpad/wave3-gate.txt G8): one full hotel booking in each of
 * the three modes, with zero requests to /llm/*. The flow is the hotel's: dates, nights, guests, search,
 * policies, choose a room, room details, HOLD (write), QUOTE (read), guest details, review, BOOK
 * (irreversible), result. Every screen is checked on arrival: h1 has focus (flow.md §14) and axe finds
 * nothing. Declining and Esc at each of the two dialogs leave nothing held or booked and put focus back
 * on the control that opened them.
 *
 * ALL TESTS ARE test.fixme until the pieces they drive exist: G3 (hotel page loads the engine and
 * shows a mode chooser, sites/hotel/shapeshift-spec.json), G6 (boot composes the flow, ports and
 * render) and G7 (the browser bundle, sites/hotel/shapeshift/shapeshift.js, is the real engine).
 * Set LANDED = true when they do; the steps below then run unchanged. Values to settle at that
 * moment sit in tests/support/gate.ts (chooserButton, TITLE, BUTTON); the specs themselves hold none.
 * S-13 (unknown outcome, reconcile) is in gate-reconcile.spec.ts.
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { waitDialogArmed } from '../support/armed';
import { countDialogOpens, dialogOpens } from '../support/assistant';
import {
  answerDialog, BUTTON, bookNow, DIALOG, driveTo, MODES, openInMode, QUOTE, readReview, storeCounts, surface, TITLE, watchModel,
} from '../support/gate';
import type { Mode } from '../support/gate';
import { STAY } from '../support/hotel';

const LANDED = true;
/** The review gives the arrival as day and month ("14 March"), the year is not shown: the stay is inside the 180-day window. */
const CHECK_IN = new RegExp(new Date(`${STAY.checkIn}T00:00:00`).toLocaleString('en-IN', { day: 'numeric', month: 'long' }));
// Every screen is audited live (the hotel ships no signed records yet), so the one-step booking in Firefox on a busy machine can take 2 minutes.
test.describe.configure({ timeout: 180_000 }); // a whole shaped booking is 10 to 25 s alone and several times that with three engines on one machine (docs/bugs.md B-060)
const WAITING_ON = 'G3 hotel mode chooser, G6 boot, G7 browser bundle (scratchpad/wave3-gate.txt)';

type Body = (args: { page: Page }) => Promise<void>;
function gated(title: string, body: Body): void {
  if (LANDED) test(title, body);
  else test.fixme(title, { annotation: { type: 'waiting-on', description: WAITING_ON } }, body);
}

for (const mode of MODES) {
  test.describe(`${mode}`, () => {
    async function start(page: Page, as: Mode = mode): Promise<{ modelCalls: () => number; modelPaths: () => string[] }> {
      const model = await watchModel(page); // before the first goto: boot is covered too
      await countDialogOpens(page);
      await openInMode(page, as);
      return { modelCalls: model.calls, modelPaths: model.paths };
    }

    gated('S-10 to S-12: search, choose, hold, quote, details, review, book, result; zero /llm/* requests', async ({ page }) => {
      const { modelCalls, modelPaths } = await start(page);
      const seen = await driveTo(page, 'result');
      test.info().annotations.push({ type: 'llm-requests', description: `${mode}: ${modelCalls()}` }); // the count the gate report quotes

      // The screens a booking must pass through, in order; lean may merge several questions into one screen.
      // The hold comes before the details (the quote needs a held room), and the review after both.
      // The room's own screen is the hold screen (its h1 is the room name and it carries "Hold this room"), so the
      // hold is checked below as a dialog that comes before the details, not as a screen of its own.
      // Lean has four screens (D-156): the stay, the room (picked, held, and the details asked on the same screen), the review, the result.
      const titles = mode === 'lean'
        ? [TITLE.dates, /^Your room$/, TITLE.review, TITLE.booked]
        : [TITLE.dates, TITLE.rooms, TITLE.room, TITLE.details, TITLE.review, TITLE.booked];
      let from = 0;
      for (const title of titles) {
        const at = seen.findIndex((s, i) => i >= from && title.test(s));
        expect(at, `screen ${String(title)} in ${seen.join(' > ')}`).toBeGreaterThanOrEqual(from);
        from = at + 1;
      }
      // The two confirmations, in this order: the hold, then (after details and review) the booking.
      const dialogs = seen.filter((s) => s.startsWith('dialog: '));
      expect(dialogs).toEqual([`dialog: ${DIALOG.hold}`, `dialog: ${DIALOG.book}`]);
      const afterHold = mode === 'lean' ? TITLE.review : TITLE.details; // lean asks the details on the room's own screen
      expect(seen.indexOf(dialogs[0] ?? ''), `hold dialog before ${String(afterHold)}`).toBeLessThan(seen.findIndex((s) => afterHold.test(s)));

      // The result: the reference, and the booking exists once; the hold was made once.
      await expect(page.getByText(/SB-\d{4}/)).toBeVisible();
      expect(await storeCounts(page)).toEqual({ holds: 1, bookings: 1 });
      expect(await dialogOpens(page), 'one dialog for the hold and one for the booking, no more (D-47)').toBe(2);
      expect(modelPaths(), 'requests to /llm/* during the whole booking').toEqual([]);
      expect(modelCalls()).toBe(0);
    });

    for (const [how, press] of [
      ['"No"', (page: Page) => answerDialog(page, BUTTON.no)],
      ['Esc', async (page: Page) => { await expect(page.getByRole('dialog')).toBeVisible(); await page.keyboard.press('Escape'); }],
    ] as const) {
      gated(`S-11: ${how} at the hold dialog holds nothing; focus returns to "Hold"`, async ({ page }) => {
        const { modelCalls } = await start(page);
        await driveTo(page, 'hold');
        const hold = surface(page).getByRole('button', { name: BUTTON.hold });
        await hold.click();
        await press(page);
        await expect(page.getByRole('dialog')).toBeHidden();
        await expect(hold).toBeFocused(); // flow.md §14: a dialog that closes returns focus to its opener
        await expect(hold, 'the screen stays on the hold step').toBeVisible();
        expect(await storeCounts(page)).toEqual({ holds: 0, bookings: 0 });
        expect(modelCalls()).toBe(0);
      });

      gated(`S-12b: ${how} at the booking dialog books nothing; back on the review with focus on "Book"`, async ({ page }) => {
        const { modelCalls } = await start(page);
        await driveTo(page, 'book');
        const box = await bookNow(page); // one-step: the teach-back is answered first
        await expect(box.getByRole('heading')).toHaveText(DIALOG.book);
        await press(page);
        await expect(page.getByRole('dialog')).toBeHidden();
        await expect(surface(page).getByRole('button', { name: BUTTON.book })).toBeFocused();
        await expect(surface(page).getByRole('heading', { level: 1, name: TITLE.review })).toBeVisible();
        expect(await storeCounts(page)).toEqual({ holds: 1, bookings: 0 }); // the hold stands; nothing was booked
        expect(modelCalls()).toBe(0);
      });
    }

    gated('S-12: the review and the booking dialog both show the stay, the quoted total and the cancellation term (I8)', async ({ page }) => {
      await start(page);
      await driveTo(page, 'review');
      // The review shows what the booking will be: room, dates, guests, price lines and the cancellation term. Large-simple and
      // one-step split it into parts ("Part n of m"), so read every part up to the one with Book, and look in the shaped surface only
      // (the page's own pages stay hidden behind it).
      const review = await readReview(page);
      // The review lists "Nights" and "Guests" as label and value, not as "2 nights".
      for (const text of [/Garden room/, CHECK_IN, new RegExp(`Nights\\s+${STAY.nights}\\b`), new RegExp(`Guests\\s+${STAY.guests}\\b`), QUOTE.roomCost, QUOTE.cleaningFee, QUOTE.total, QUOTE.term]) {
        expect(review, `the review parts say ${String(text)}`).toMatch(text);
      }
      // The dialog repeats the total and the term next to the "Yes" it asks for: no price appears only after the click.
      const box = await bookNow(page);
      await expect(box.getByText(QUOTE.total)).toBeVisible();
      await expect(box.getByText(QUOTE.term)).toBeVisible();
    });
  });
}

test.describe('lean', () => {
  gated('S-12d: a double activation of "Book" opens one dialog and books once', async ({ page }) => {
    await watchModel(page);
    await countDialogOpens(page);
    await openInMode(page, 'lean');
    await driveTo(page, 'book');
    const holdOpens = await dialogOpens(page);
    await surface(page).getByRole('button', { name: BUTTON.book }).dblclick(); // the second activation reuses the first's idempotency key
    // Not answerDialog(): the second click lands on the modal's backdrop, which takes focus off the dialog's heading (a browser
    // default, not the dialog's doing), so the "heading has focus" check does not apply here. Opening is covered by every other spec.
    const box = page.getByRole('dialog');
    await expect(box).toBeVisible();
    await waitDialogArmed(page); // the buttons ignore presses for DIALOG_ARM_MS (NEW-16)
    await box.getByRole('button', { name: BUTTON.yes }).click();
    await expect(box).toBeHidden();
    await expect(surface(page).getByRole('heading', { level: 1, name: TITLE.booked })).toBeVisible();
    expect(await dialogOpens(page) - holdOpens, 'dialogs for the booking').toBe(1);
    expect(await storeCounts(page)).toEqual({ holds: 1, bookings: 1 });
  });
});
