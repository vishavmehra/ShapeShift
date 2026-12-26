/**
 * hotel-hold-watch: the 10-minute hold on the details page AND on the review page (WCAG 2.2.1 Timing
 * Adjustable, a11y review 2, D-83). With a faked clock: no warning until holdWarnSeconds (120) are left;
 * the warning is one alert, spoken once, that says how long is left and how to keep the room; More time
 * extends the hold and puts focus on the new time (the button goes away, focus must not fall to the body);
 * the next window warns again; and the end is announced with a way out.
 * Observed through the pages only. The unit side is sites/hotel/test/hold-watch.test.mjs.
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { expectAxeClean } from '../support/a11y';
import { holdGardenRoom, submitDetails, TODAY } from '../support/hotel';

const WARNING = 'Your room is held for 2 more minutes. Choose More time to keep it.';
const ENDED = 'Your hold on this room has ended.';

/**
 * The hold is made at about TODAY (09:00 hotel time) and lasts 10 minutes. The fake clock keeps running in
 * real time after install(), so the steps below leave a margin of tens of seconds; the exact second of the
 * warning is in the unit test (sites/hotel/test/hold-watch.test.mjs).
 */
async function startOn(page: Page, where: 'details' | 'review'): Promise<void> {
  await page.clock.install({ time: new Date(TODAY) });
  await holdGardenRoom(page);
  if (where === 'review') await submitDetails(page);
}

/** Counts every change to the alert's text from now on, so "spoken once" is a count, not a hope. */
async function countAlertWrites(page: Page): Promise<void> {
  await page.evaluate(() => {
    const writes: string[] = [];
    (window as unknown as { __alertWrites: string[] }).__alertWrites = writes;
    const alert = document.querySelector('#hold-status');
    if (alert) {
      new MutationObserver((records) => records.forEach(() => writes.push(alert.textContent ?? ''))).observe(alert, {
        childList: true,
        characterData: true,
        subtree: true,
      });
    }
  });
}
const alertWrites = (page: Page): Promise<string[]> =>
  page.evaluate(() => (window as unknown as { __alertWrites: string[] }).__alertWrites);

for (const where of ['details', 'review'] as const) {
  test.describe(`the hold on the ${where} page`, () => {
    test.fixme(({ browserName }) => browserName === 'webkit', 'the fake clock slows axe about 3x in WebKit and the live audit (I5) fails; this test needs the clock to move (scratchpad/integration/b9/webkit-audit.txt)');
    test('says nothing until 2 minutes are left, then warns once, as an alert that names the way out', async ({ page }) => {
      await startOn(page, where);
      const status = page.locator('#hold-status');
      const more = page.getByRole('button', { name: 'More time' });
      await expect(status).toHaveAttribute('role', 'alert'); // assertive (accessibility.md 4)
      await expect(page.locator('#hold-until')).toHaveText('Held until 09:10 (hotel time).');
      await countAlertWrites(page);

      await page.clock.fastForward('07:00'); // about 3 minutes left
      await expect(status).toHaveText('');
      await expect(more).toBeHidden();

      await page.clock.runFor('01:30'); // every second ticks: the warning comes at 2 minutes left
      await expect(status).toHaveText(WARNING);
      await expect(more).toBeVisible();
      await expectAxeClean(page, `${where}: hold warning`);

      await page.clock.runFor('00:30'); // thirty more ticks: nothing is said again
      expect(await alertWrites(page)).toEqual([WARNING]);
    });

    test('More time extends the hold, puts focus on the new time, and the next window warns again', async ({ page }) => {
      await startOn(page, where);
      await page.clock.fastForward('08:30'); // about 1.5 minutes left
      const more = page.getByRole('button', { name: 'More time' });
      await expect(more).toBeVisible();
      await countAlertWrites(page);

      await more.click(); // 10 more minutes from about 09:08:30
      await expect(page.locator('#hold-until')).toHaveText(/^Held until 09:1[89] \(hotel time\)\.$/);
      await expect(page.locator('#hold-until')).toBeFocused(); // not the body
      await expect(more).toBeHidden();
      await expect(page.locator('#hold-status')).toHaveText('');
      await expectAxeClean(page, `${where}: after More time`);

      await page.clock.runFor('08:10'); // 2 minutes left on the new hold
      await expect(page.locator('#hold-status')).toHaveText(WARNING);
      await expect(more).toBeVisible();
      expect(await alertWrites(page)).toEqual(['', WARNING]); // cleared by More time, then said once
    });

    test('the end is announced, with a way out, and focus does not fall to the body', async ({ page }) => {
      await startOn(page, where);
      await page.clock.fastForward('08:30');
      const more = page.getByRole('button', { name: 'More time' });
      await more.focus();
      await expect(more).toBeFocused();

      await page.clock.fastForward('02:00'); // the hold ran out
      await expect(page.locator('#hold-status')).toHaveText(ENDED);
      await expect(more).toBeHidden();
      const again = page.locator('#hold-again').getByRole('link', { name: 'Choose a room again' });
      await expect(again).toBeVisible();
      await expect(again).toBeFocused(); // the button that had focus is gone
      await expectAxeClean(page, `${where}: hold ended`);
    });
  });
}

test('the details page: the privacy note comes first and the name field is described by it', async ({ page }) => {
  await page.clock.setFixedTime(TODAY);
  await holdGardenRoom(page);
  const name = page.getByRole('textbox', { name: 'Your full name' });
  await expect(name).toHaveAccessibleDescription(/Your name and email stay in this tab/);
});
