/**
 * One full hotel booking in each of the three modes against the deployed (or local) hotel (docs/submission.md section 10 step 2), driven the
 * way tests/e2e/gate.spec.ts drives it: the page's own mode chooser, then the screens by their headings, two dialogs (hold, book), the
 * reference SB-nnnn. The model is blocked for the whole booking: a booking must work with zero model calls. The booking lands in this
 * browser's demo store only; it is real in the sense that it uses the deployed pages and the irreversible-action dialog.
 */
import { expect, test } from '@playwright/test';
import { DIALOG, driveTo, MODES, openInMode, storeCounts, TITLE, watchModel } from '../support/gate';
import { countDialogOpens, dialogOpens } from '../support/assistant';
import { expectBannerIfAsked, startTestSession } from './support/session';
import { targets } from './support/targets';

// A shaped booking is 10 to 25 s on a fast machine; a deployed site adds the network. SS_SMOKE_BOOKING_MS widens the budget for a slow engine or host.
test.describe.configure({ timeout: Number(process.env['SS_SMOKE_BOOKING_MS'] ?? 120_000) });

for (const mode of MODES) {
  test(`${mode}: search, choose, hold, details, review, book, result, with zero /llm requests`, async ({ page }) => {
    const model = await watchModel(page);
    await countDialogOpens(page);
    await startTestSession(page, targets.hotel);
    await openInMode(page, mode);
    await expectBannerIfAsked(page);
    const seen = await driveTo(page, 'result');

    const dialogs = seen.filter((s) => s.startsWith('dialog: '));
    expect(dialogs, `screens: ${seen.join(' > ')}`).toEqual([`dialog: ${DIALOG.hold}`, `dialog: ${DIALOG.book}`]);
    expect(seen.some((s) => TITLE.booked.test(s))).toBe(true);
    await expect(page.getByText(/SB-\d{4}/)).toBeVisible();
    expect(await storeCounts(page)).toEqual({ holds: 1, bookings: 1 });
    expect(await dialogOpens(page)).toBe(2);
    expect(model.paths(), 'requests to /llm/* during the booking').toEqual([]);
  });
}
