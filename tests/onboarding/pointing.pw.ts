/**
 * The pointing check, "My settings" per-line changes, the notices a visitor hears, a browser with no storage and
 * shared-computer mode, in three engines, on tests/onboarding/fixture.
 * Run: npx playwright test -c tests/onboarding/playwright.config.ts pointing
 * Covers flow.md S-02 S-50 S-51, privacy.md §7 (T-002 T-003 T-011 T-016 T-021 T-023 T-024 T-027 T-048 T-052).
 * The check is played with a scripted clock (helpers.ts playTapCheck): exact times, exact positions, no luck.
 */
import { expect, test } from '@playwright/test';
import { KIOSK_IDLE_MS, KIOSK_WARN_MS } from '../../packages/core/src/config/thresholds';
import { FLAT_POINTER, GOOD_POINTER, dbExists, finish, load, playTapCheck, press, state, toSummary } from './helpers';

const status = (page: import('@playwright/test').Page) => page.locator('#site-header').getByRole('status');

test.describe('the pointing check (flow.md S-02)', () => {
  test('a good check sizes the buttons: the result is shown in words, kept as a measured need, and reaches the page', async ({ page }) => {
    await load(page);
    expect(await page.evaluate(() => window.ssTest.needsKeys())).toBeNull();
    await toSummary(page, 'large-simple', GOOD_POINTER);
    await expect(page.locator('ss-onboard dl')).toContainText(/About \d+(\.\d)? cm wide/);
    await expect(page.locator('ss-onboard dl')).toContainText('Measured from your taps.');
    await press(page, 'Use these settings');
    await expect(page.getByRole('heading', { name: 'Shaped page (large-simple)' })).toBeFocused();
    expect(await page.evaluate(() => window.ssTest.needsKeys())).toBe('1'); // one measured need; its value never reaches a page
    await page.reload();
    await page.evaluate(() => window.ssTest.ready);
    await press(page, 'Use my settings');
    await expect(page.getByRole('heading', { name: 'Shaped page (large-simple)' })).toBeFocused();
    expect(await page.evaluate(() => window.ssTest.needsKeys())).toBe('1'); // and it came back from the encrypted copy
  });

  test('a check with nothing to fit says "We\'ll use standard sizes" and keeps the standard buttons (T-052)', async ({ page }) => {
    await load(page);
    await press(page, 'Personalise this site');
    await press(page, /^Standard/);
    await playTapCheck(page, FLAT_POINTER);
    await expect(page.getByRole('heading', { name: 'Your tap check is done' })).toBeFocused();
    await expect(page.locator('ss-onboard')).toContainText("We'll use standard sizes.");
    await press(page, 'Try again');
    await expect(page.getByRole('heading', { name: 'Check how you tap' })).toBeFocused();
    await playTapCheck(page, FLAT_POINTER);
    await press(page, 'Continue');
    await expect(page.locator('ss-onboard dl')).toContainText('Standard sizes');
    await press(page, 'Use these settings');
    await expect(page.getByRole('heading', { name: 'Shaped page (lean)' })).toBeFocused();
    expect(await page.evaluate(() => window.ssTest.needsKeys())).toBe('0');
  });

  test('optional and skippable by keyboard: no timer, nothing kept, Skip leaves the standard sizes (T-016)', async ({ page }) => {
    await load(page);
    await press(page, 'Personalise this site');
    await press(page, /^Standard/);
    const start = page.getByRole('button', { name: 'Start' });
    await start.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('.ss-calibrate-progress')).toHaveText('Circle 1 of 12');
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Skip' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: 'Check your settings' })).toBeFocused();
    await expect(page.locator('ss-onboard dl')).toContainText('Standard sizes');
  });

  test('there is no time limit: the circle waits (T-011)', async ({ page }) => {
    await page.clock.install();
    await load(page);
    await press(page, 'Personalise this site');
    await press(page, /^Standard/);
    await press(page, 'Start');
    await page.clock.fastForward('01:00:00');
    await expect(page.locator('.ss-calibrate-progress')).toHaveText('Circle 1 of 12');
    await expect(page.locator('.ss-calibrate-target')).toBeVisible();
  });

  test('the circles are not in the accessibility tree and Skip is always there (accessibility.md 8D)', async ({ page }) => {
    await load(page);
    await press(page, 'Personalise this site');
    await press(page, /^Standard/);
    await press(page, 'Start');
    await expect(page.locator('.ss-calibrate-target')).toHaveAttribute('aria-hidden', 'true');
    await expect(page.getByRole('group', { name: /^Tap area/ })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Skip' })).toBeVisible();
  });
});

test.describe('My settings (flow.md S-50)', () => {
  test('the button size line: check again, then standard sizes, each with its "What changed" sentence', async ({ page }) => {
    await load(page);
    await finish(page, 'large-simple');
    await press(page, 'My settings');
    await expect(page.locator('ss-preferences dl')).toContainText('Standard sizes');
    await press(page, 'Change Button size');
    await press(page, 'Check how I tap again');
    await expect(page.getByRole('heading', { name: 'Check how you tap' })).toBeFocused();
    await playTapCheck(page, GOOD_POINTER);
    await expect(page.locator('ss-preferences .ss-prefs-changed')).toHaveText(/^Changed: buttons will be about \d+(\.\d)? cm wide\.$/);
    await expect(page.locator('ss-preferences dl')).toContainText('Measured from your taps.');
    expect(await page.evaluate(() => window.ssTest.needsKeys())).toBe('1');
    await expect(page.getByRole('button', { name: 'Change Button size' })).toHaveAttribute('aria-expanded', 'true'); // still open: where the visitor left it
    await press(page, 'Use standard sizes');
    await expect(page.locator('ss-preferences .ss-prefs-changed')).toHaveText("Changed: we'll use standard sizes.");
    expect(await page.evaluate(() => window.ssTest.needsKeys())).toBe('0');
  });

  test('every line says where its value came from, and Change opens one control at a time per line', async ({ page }) => {
    await load(page);
    await finish(page);
    await press(page, 'My settings');
    await expect(page.locator('ss-preferences dl')).toContainText('You chose this.');
    const change = page.getByRole('button', { name: 'Change Share my look' });
    await expect(change).toHaveAttribute('aria-expanded', 'false');
    await change.click();
    await expect(change).toHaveAttribute('aria-expanded', 'true');
    await page.getByRole('checkbox', { name: 'Share my look' }).uncheck();
    await expect(page.locator('ss-preferences .ss-prefs-changed')).toHaveText('Changed: Share my look is now No.');
    await change.click();
    await expect(change).toHaveAttribute('aria-expanded', 'false');
  });

  test('"Done" after only a sharing change does not move focus to the page', async ({ page }) => {
    await load(page);
    await finish(page);
    await press(page, 'My settings');
    await press(page, 'Change Share my look');
    await page.getByRole('checkbox', { name: 'Share my look' }).uncheck();
    await press(page, 'Done');
    await expect(page.getByRole('button', { name: 'My settings' })).toBeFocused(); // back to the opener, as before
  });

  test('the screen reader preset has no button size line', async ({ page }) => {
    await load(page);
    await press(page, 'Personalise this site');
    await press(page, /^Screen reader friendly/);
    await press(page, 'Use these settings');
    await press(page, 'My settings');
    await expect(page.locator('ss-preferences')).not.toContainText('Button size');
    await expect(page.locator('ss-preferences dl')).toContainText('Screen reader friendly');
  });

  test('the honest scope of the encrypted copy is on the panel (T-022)', async ({ page }) => {
    await load(page);
    await finish(page);
    await press(page, 'My settings');
    await expect(page.locator('ss-preferences')).toContainText('cannot be read as plain text');
    await expect(page.locator('ss-preferences')).toContainText('someone who can use this browser while you are away');
  });
});

test.describe('what the visitor is told', () => {
  test('returning, paused, resumed (T-003, T-023)', async ({ page }) => {
    await load(page);
    await finish(page, 'large-simple');
    await page.reload();
    await page.evaluate(() => window.ssTest.ready);
    await press(page, 'Use my settings');
    await expect(status(page)).toHaveText('Using your settings: Large and simple.');
    await press(page, 'Show original');
    await expect(status(page)).toHaveText('Showing the original page. Your settings are not lost.');
    await press(page, 'Back to my version');
    await expect(status(page)).toHaveText('Back to your version.');
  });
});

test.describe('a browser that will not store (T-048)', () => {
  const BROKEN = {
    'no IndexedDB at all (access throws)': () => {
      Object.defineProperty(window, 'indexedDB', {
        get() {
          throw new DOMException('denied', 'SecurityError');
        },
      });
    },
    'IndexedDB that refuses to open': () => {
      IDBFactory.prototype.open = () => {
        throw new DOMException('blocked', 'InvalidStateError');
      };
    },
  };
  for (const [name, script] of Object.entries(BROKEN)) {
    test(`${name}: onboarding still completes and the page says it is memory-only`, async ({ page }) => {
      await page.addInitScript(script);
      await page.goto('/index.html');
      await page.evaluate(() => window.ssTest.ready);
      await toSummary(page, 'lean');
      await expect(page.locator('ss-onboard dl')).toContainText('This browser cannot keep settings.');
      await press(page, 'Use these settings');
      await expect(page.getByRole('heading', { name: 'Shaped page (lean)' })).toBeFocused();
      await expect(status(page)).toHaveText('Your settings are kept only while this page is open.');
      await press(page, 'My settings');
      await expect(page.locator('ss-preferences dl')).toContainText('Not kept, this browser cannot');
      await expect(page.getByRole('button', { name: 'Change Remember on this device' })).toHaveCount(0);
    });
  }
});

test.describe('shared computer mode (privacy.md §7, T-024)', () => {
  test('nothing is kept, there is no choice to make, and the summary says so', async ({ page }) => {
    await load(page, '?kiosk=1');
    await toSummary(page, 'lean');
    await expect(page.locator('ss-onboard dl')).toContainText('Shared computer: nothing is kept on this device.');
    await expect(page.getByRole('button', { name: 'Change Remember on this device' })).toHaveCount(0);
    await press(page, 'Use these settings');
    await expect(page.getByRole('heading', { name: 'Shaped page (lean)' })).toBeFocused();
    expect(await dbExists(page)).toBe(false);
    await press(page, 'My settings');
    await expect(page.locator('ss-preferences dl')).toContainText('Not kept, shared computer');
    await expect(page.locator('ss-preferences')).toContainText('This is a shared computer');
  });

  test(`warns after ${KIOSK_IDLE_MS / 1000} s idle, gives ${KIOSK_WARN_MS / 1000} s to keep, and any key keeps the settings (WCAG 2.2.1)`, async ({ page }) => {
    await load(page, '?kiosk=1');
    await finish(page);
    await page.evaluate((ms) => window.ssTest.kioskAdvance(ms), KIOSK_IDLE_MS);
    await expect(status(page)).toHaveText(`This shared computer will clear your settings in ${KIOSK_WARN_MS / 1000} seconds. Press any key to keep them.`);
    await page.keyboard.press('Shift');
    await expect(status(page)).toHaveText('');
    await page.evaluate((ms) => window.ssTest.kioskAdvance(ms), KIOSK_WARN_MS * 2);
    expect(await state(page)).toBe('active');
  });

  test('left alone through the warning, everything is forgotten and the original page is back', async ({ page }) => {
    await load(page, '?kiosk=1');
    await finish(page);
    await page.evaluate((ms) => window.ssTest.kioskAdvance(ms), KIOSK_IDLE_MS + KIOSK_WARN_MS);
    await expect.poll(() => state(page)).toBe('none');
    await expect(page.locator('#original')).toBeVisible();
    await expect(status(page)).toHaveText('Your settings were deleted.');
    await expect(page.getByRole('button', { name: 'Personalise this site' })).toBeVisible();
  });
});
