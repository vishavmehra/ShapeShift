/**
 * The gate journey as a regression baseline (docs/flow.md S-10 to S-12): one full hotel booking per mode with zero model
 * requests. What is pinned, byte for byte, is the journey as a visitor lives it: the screens in order, the words of both
 * confirmation dialogs (the room, the dates, the price lines, the cancellation term: I8), the result, and what the
 * hotel's store recorded. What is ASSERTED on every screen, not just recorded: focus is on the new h1 (flow.md §14) and
 * axe finds nothing. Lean stops at the rooms screen while the lean rooms bug stands (see plans.spec.ts).
 */
import { expect, test } from '@playwright/test';
import { expectAxeClean } from '../support/a11y';
import { COPY } from '../fault/support/copy';
import { countDialogOpens, dialogOpens } from '../support/assistant';
import { driveTo, LEAN_ROOMS_BUG, MODES, openInMode, readStore, watchModel } from '../fault/support/hotel-flow';
import { matchSnapshot } from './support/snapshot';

/** While lean cannot pass the rooms screen the stall is certain: do not wait the full 30 s for it. */
const STALL = { moveTimeoutMs: LEAN_ROOMS_BUG ? 4_000 : 30_000 };

for (const mode of MODES) {
  test(`gate journey ${mode}: screens, dialogs, result and store match the baseline; every screen has focus on its h1 and is axe-clean`, async ({ page }) => {
    const model = watchModel(page);
    await countDialogOpens(page);
    await openInMode(page, mode, { frozen: true });
    const screens: { screen: string; focusOnH1: boolean }[] = [];
    const dialogs: string[] = [];
    const reached = await driveTo(
      page,
      'result',
      async (key, again) => {
        // Focus is set just after the commit: wait for it, then record it (a screen that never gets it is a finding).
        const focusOnH1 = await expect.poll(() => page.evaluate(() => document.activeElement === document.querySelector('[data-ss-screen] h1')), { timeout: 5_000 }).toBe(true).then(() => true, () => false);
        // The same screen asking again (lean's room page after the hold, D-156) is one screen in the count; it is still checked.
        if (again !== true) screens.push({ screen: key, focusOnH1 });
        else expect(focusOnH1, `the h1 of "${key}" has focus after it asks again`).toBe(true);
        await expectAxeClean(page, `gate journey ${mode}: ${key}`);
      },
      (text) => dialogs.push(text),
      STALL,
    ).then(() => true, (error: unknown) => {
      if (mode === 'lean' && LEAN_ROOMS_BUG) return false;
      throw error;
    });

    const store = await readStore(page);
    const journey = {
      mode,
      reachedResult: reached,
      screens,
      dialogs,
      result: reached ? await page.getByText(COPY.reference).first().textContent() : null,
      store: { holds: store.holds, bookings: store.bookings },
      dialogsOpened: await dialogOpens(page),
      requestsToModel: model.paths(),
    };
    matchSnapshot(`journey-${mode}.json`, JSON.stringify(journey, null, 2));
    expect(screens.filter((s) => !s.focusOnH1).map((s) => s.screen), 'screens whose h1 did not get focus (flow.md §14)').toEqual([]);
    expect(model.paths()).toEqual([]);
  });
}
