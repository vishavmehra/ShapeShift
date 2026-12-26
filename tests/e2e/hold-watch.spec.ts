/**
 * Hold watch in Site mode (D-109, D-145; WCAG 2.2.1 Timing Adjustable). Once a room is held, the shaped pages watch
 * the clock for the visitor:
 *   - at HOLD_WARNING_MS before the end, one assertive alert says how many minutes are left; focus does not move;
 *   - "More time" opens one dialog; the visitor stays on the button (not the h1), and the status shows the new end;
 *   - at the end, one alert says the hold ended, the screen changes to the way out (the room list: in lean the room's own screen, D-156), focus on its h1;
 *   - what the visitor has typed on the details screen survives the redraw that More time causes.
 * Time moves with page.clock (installed by openInMode, so it flows), never by waiting. The guest name is synthetic.
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { HOLD_DURATION_MS, HOLD_WARNING_MS } from '../../packages/core/src/config/thresholds';
import { countDialogOpens, dialogOpens } from '../support/assistant';
import { expectFocusOnScreenHeading } from '../support/focus';
import { answerDialog, BUTTON, driveTo, openInMode, surface, watchModel } from '../support/gate';
import { GUEST } from '../support/hotel';

const MORE_TIME = { name: 'More time' } as const; // core copy hold.more
const EXTEND_YES = /^Hold for longer$/; // confirm.extend_hold.accept
const WARNING = /held for \d+ more minutes?/; // hold.warning, hold.warning.one
const ENDED = 'Your hold on this room has ended.'; // hold.ended
const STATUS = /Your room is held until/; // hold.until

const alert = (page: Page, text: string | RegExp) => page.getByRole('alert').filter({ hasText: text });
const nameBox = (page: Page) => surface(page).getByLabel(/(full )?name/i);

/**
 * A room held, the visitor where the details are asked, with the clock running. Lean asks them on the room's own screen, under the hold's
 * end time (D-156), so there is no screen titled "Your details" to stop at: the room is held by its button and its dialog.
 */
async function heldOnDetails(page: Page): Promise<void> {
  await countDialogOpens(page);
  await watchModel(page);
  await openInMode(page, 'lean');
  await driveTo(page, 'hold');
  await surface(page).getByRole('button', { name: BUTTON.hold }).click();
  await answerDialog(page, BUTTON.yes);
  await expect(surface(page).getByText(STATUS)).toBeVisible();
}
const warnNow = (page: Page): Promise<void> => page.clock.fastForward(HOLD_DURATION_MS - HOLD_WARNING_MS + 1);

test.describe('D-145 hold watch', () => {
  // These tests move time with page.clock. openInMode does not install the fake clock in WebKit (the sandbox's live audit fails under it,
  // support/gate.ts), so the first fastForward installs it from time 0 and the hold, timed by the real clock, never nears its end
  // (probe 2026-12-27: Date.now() went from 1798328013187 to 480004). Chromium and Firefox run all three; WebKit waits on that gap.
  test.fixme(({ browserName }) => browserName === 'webkit', 'WebKit has no fake clock under openInMode (support/gate.ts), and these tests move time');
  test('the warning comes once, in the one alert region before the screens, and focus stays where it was', async ({ page }) => {
    await heldOnDetails(page);
    const region = page.locator('[data-ss-alert]');
    await expect(region, 'the alert region exists, empty, before any warning').toHaveAttribute('role', 'alert');
    await expect(region).toHaveText('');
    expect(await region.evaluate((el) => el.nextElementSibling?.id), 'it sits just before the render root').toBe('ss-root');

    await nameBox(page).focus();
    await warnNow(page);
    await expect(alert(page, WARNING)).toHaveCount(1);
    await expect(nameBox(page), 'the warning does not take focus').toBeFocused();
    await page.clock.fastForward(HOLD_WARNING_MS / 4);
    await expect(alert(page, WARNING), 'not repeated as time passes').toHaveCount(1);
  });

  test('More time opens one dialog, focus stays on the button, the status shows the new end, and a typed name survives the redraw', async ({ page }) => {
    await heldOnDetails(page);
    await nameBox(page).fill(GUEST.name);
    const before = (await surface(page).getByText(STATUS).textContent()) ?? '';
    await warnNow(page);
    await expect(alert(page, WARNING)).toHaveCount(1);

    const opened = await dialogOpens(page);
    const more = surface(page).getByRole('button', MORE_TIME);
    await more.click();
    await expect(page.getByRole('dialog')).toHaveCount(1);
    expect(await dialogOpens(page), 'one dialog for the one tap').toBe(opened + 1);
    await answerDialog(page, EXTEND_YES);

    await expect(more, 'focus is on More time, not the h1').toBeFocused();
    await expect(page.getByRole('heading', { level: 1 })).not.toBeFocused();
    await expect(alert(page, WARNING), 'the warning is withdrawn').toHaveCount(0);
    await expect.poll(async () => (await surface(page).getByText(STATUS).textContent()) ?? '', 'the status shows the new end').not.toBe(before);
    await expect(nameBox(page), 'what was typed is still there').toHaveValue(GUEST.name);
  });

  test('at the end: one "ended" alert, the screen changes to the way out, focus on its h1', async ({ page }) => {
    await heldOnDetails(page);
    await warnNow(page);
    await page.clock.fastForward(HOLD_WARNING_MS + 1);
    await expect(alert(page, ENDED)).toHaveCount(1);
    // Lean lists the rooms on the room's own screen (D-156), so the way out is that screen again, with nothing held on it.
    await expect(page.getByRole('heading', { level: 1, name: /^Your room$/ }), 'the way out is the room list').toBeVisible();
    await expect(surface(page).getByText(STATUS), 'the hold line is gone').toHaveCount(0);
    await expect(surface(page).getByRole('button', { name: BUTTON.hold }), 'a room can be held again').toBeVisible();
    await expectFocusOnScreenHeading(page);
    await page.clock.fastForward(HOLD_DURATION_MS);
    await expect(alert(page, ENDED), 'said once').toHaveCount(1);
  });
});
