/**
 * Persona Leah (design-doc 29): she points with her head and books a room, in large-simple (her primary) and one-step (her
 * alternate). A real page with the real catalog, tap path, dialog presenter, head-pointer loop, voice controller and the dialog's
 * Talk (tests/head/fixture/leah.html); the camera, face model and speech recogniser are stand-ins (leah.ts). Proves, end to end:
 *   - resting the head on Book opens the runtime's dialog, and the press came through the bus as "head";
 *   - resting on the dialog's accept never books (D-48, D-151a): the head pointer cannot accept an irreversible step;
 *   - the booking is made by the visitor's own words, through the dialog's Talk (reached by head dwell) and the phrase "confirm";
 *   - a dwell that lands a little off a button still presses it (the magnet), and one that lands far off presses nothing.
 */
import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

const MODES = ['large-simple', 'one-step'] as const;
const dialog = (page: Page): Locator => page.getByRole('dialog');
const runtime = (page: Page) => page.evaluate(() => window.ssLeah.runtime());
const look = (page: Page, name: string | null, ms: number, offset?: { x: number; y: number }) =>
  page.evaluate(({ name, ms, offset }) => window.ssLeah.look(name, ms, offset), { name, ms, offset });

async function start(page: Page, mode: (typeof MODES)[number]): Promise<void> {
  await page.goto('/leah.html');
  await page.evaluate((m) => document.documentElement.setAttribute('data-ss-mode', m), mode);
  await page.getByRole('button', { name: 'Turn on voice', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Talk', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Turn on head pointer', exact: true }).click();
  await page.getByRole('button', { name: 'Download and start', exact: true }).click();
  await expect(page.locator('ss-head-control').getByRole('status')).toHaveText('Look at the middle of the screen and keep your head still.');
  await look(page, null, 1200); // a steady head: calibration
  await expect(page.locator('ss-head-control').getByRole('status')).toContainText('Ready.');
}

for (const mode of MODES) {
  test.describe(`Leah, ${mode}`, () => {
    test.beforeEach(({ browserName }) => test.skip(browserName !== 'chromium', 'Chromium only: the head pointer is proven there (docs/testing.md 11)'));

    test('resting on Book opens the dialog; resting on its accept never books', async ({ page }) => {
      await start(page, mode);
      await look(page, 'Book this room', 1600);
      await expect(dialog(page)).toBeVisible();
      expect(await runtime(page)).toMatchObject({ booked: 0, taps: ['$flow.next:head'] });
      await look(page, 'Yes, book it', 3000);
      expect((await runtime(page)).booked).toBe(0);
      expect((await runtime(page)).decisions).not.toContain('accept');
    });

    test('she books by dwelling on the dialog\'s Talk and saying "confirm": once, and only then', async ({ page }) => {
      await start(page, mode);
      await look(page, 'Book this room', 1600);
      await expect(dialog(page)).toBeVisible();
      await look(page, 'Talk', 1600); // a dwell on the Talk inside the dialog
      await expect(dialog(page).getByRole('status')).toHaveText('Listening…');
      await page.waitForFunction(() => document.querySelector('ss-dialog-presenter')?.armed === true); // NEW-16: the buttons ignore the first 500 ms
      await page.evaluate(() => window.ssLeah.hear('confirm'));
      await expect(dialog(page)).toBeHidden();
      expect(await runtime(page)).toMatchObject({ booked: 1, decisions: ['accept'], taps: ['$flow.next:head'] });
      await look(page, 'Book this room', 200);
      expect((await runtime(page)).booked).toBe(1);
    });

    test('a dwell that fires in the dialog\'s first moments is ignored (NEW-16); once armed the same rest declines', async ({ page }) => {
      await start(page, mode);
      // One page task chain, so no round trip to the test can eat the window: Book opens the dialog, the pointer goes to No, and
      // its 800 ms of frames pass in no time at all, so the dwell fires inside the arming window.
      const armedAfterDwell = await page.evaluate(async () => {
        window.ssLeah.look('Book this room', 1600);
        while (!window.ssLeah.dialogOpen()) await new Promise((done) => setTimeout(done, 0));
        window.ssLeah.look('No, go back', 1600);
        return document.querySelector('ss-dialog-presenter')?.armed;
      });
      expect(armedAfterDwell).toBe(false);
      expect((await runtime(page)).decisions).toEqual([]);
      await expect(dialog(page)).toBeVisible();
      await page.waitForFunction(() => document.querySelector('ss-dialog-presenter')?.armed === true);
      await look(page, null, 600); // the ignored dwell is spent, not queued: the pointer leaves the button and rests on it again
      await look(page, 'No, go back', 1600);
      await expect(dialog(page)).toBeHidden();
      expect((await runtime(page)).decisions).toEqual(['decline']);
    });

    test('a rest a little off a button still presses it; a rest far from every button presses nothing', async ({ page }) => {
      await start(page, mode);
      await look(page, 'Book this room', 1600, { x: 0, y: 30 }); // about 30 px below the centre of the button
      await expect(dialog(page)).toBeVisible();
      await page.waitForFunction(() => document.querySelector('ss-dialog-presenter')?.armed === true); // NEW-16
      await dialog(page).getByRole('button', { name: 'No, go back' }).click();
      await expect(dialog(page)).toBeHidden();
      const before = (await runtime(page)).taps.length;
      await look(page, 'Book this room', 1600, { x: 600, y: 0 }); // far from every control
      expect((await runtime(page)).taps.length).toBe(before);
    });
  });
}
