/**
 * flow.md §13, S-50 to S-54 (T-436): the settings, pause and forget sequences, on the hotel's shaped screens.
 *   S-53 Ask someone I trust   built here: the share sheet gets a plain summary; no share sheet gives a text area and Copy; a closed share
 *                              sheet sends nothing and focus stays on the button (ss-trust.ts)
 *   S-54 Hold time warning     tests/e2e/hold-watch.spec.ts (fake clock) and tests/fault/flow-f07-hold-expired.spec.ts
 *   S-50 Change a setting      My settings changes the look mid-flow: the answers and the step are kept, the h1 takes focus, the choice is remembered
 *   S-51 Pause and show original   Show original and Back to my version: the same step comes back
 *   S-52 Forget me             asks first ("No, keep them" deletes nothing); "Yes" returns to the original page and says so
 *                              (what is left in storage afterwards: tests/e2e/privacy.spec.ts, T-417)
 * They run through the hotel's header strip (installControlSurface), which the same flow on the fixture proves in tests/onboarding.
 * Chromium only. No request to /llm/*.
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { expectFocusOnScreenHeading } from '../support/focus';
import { answerDialog, BUTTON, driveTo, openInMode, surface, TITLE, watchModel } from '../support/gate';
import { GUEST } from '../support/hotel';
import { controllerState, launcher, NOTE, openHotel, openSettings, originalMain, personaliseAs, preferences, profileDbExists, STRIP, strip, stripButton } from '../support/personalise';

test.skip(({ browserName }) => browserName !== 'chromium', 'one engine here; the engines are covered by the gate');
test.describe.configure({ timeout: 120_000 });

const ASK = 'Ask someone I trust';

/** The lean room page, held, with the guest's details typed: the screen on which the summary must still hold no personal word. */
async function heldAndTyped(page: Page): Promise<void> {
  await watchModel(page);
  await openInMode(page, 'lean');
  await driveTo(page, 'hold');
  await surface(page).getByRole('button', { name: BUTTON.hold }).click();
  await answerDialog(page, BUTTON.yes);
  await surface(page).getByRole('textbox', { name: /full name/i }).fill(GUEST.name);
  await surface(page).getByRole('textbox', { name: /email/i }).fill(GUEST.email);
}

const noPersonalWord = (text: string): void => {
  expect(text, 'the summary holds no typed name').not.toMatch(/Asha|Verma/);
  expect(text, 'the summary holds no typed email').not.toContain(GUEST.email);
};

test.describe('S-53 Ask someone I trust', () => {
  test('with a share sheet: it gets the words of the screen and nothing the visitor typed', async ({ page }) => {
    await page.addInitScript(() => {
      const shared: unknown[] = ((window as unknown as { __shared: unknown[] }).__shared = []);
      Object.defineProperty(navigator, 'share', { value: async (data: unknown) => void shared.push(data), configurable: true });
    });
    await heldAndTyped(page);
    await surface(page).getByRole('button', { name: ASK }).click();
    await expect.poll(() => page.evaluate(() => (window as unknown as { __shared: unknown[] }).__shared.length)).toBe(1);
    noPersonalWord(JSON.stringify(await page.evaluate(() => (window as unknown as { __shared: unknown[] }).__shared)));
  });

  test('without a share sheet: a read-only text area with focus, a Copy button, and "Copied" said once', async ({ page }) => {
    await page.addInitScript(() => Object.defineProperty(navigator, 'share', { value: undefined, configurable: true }));
    // The copy is the page's own gesture; headless Chromium refuses clipboard writes without this grant, and ss-trust then says nothing (blocked copy).
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await heldAndTyped(page);
    await surface(page).getByRole('button', { name: ASK }).click();
    const area = surface(page).getByRole('textbox', { name: 'A summary you can send to someone you trust' });
    await expect(area).toBeFocused();
    noPersonalWord(await area.inputValue());
    await surface(page).getByRole('button', { name: 'Copy' }).click();
    await expect(surface(page).getByRole('status').filter({ hasText: /^Copied/ })).toHaveCount(1);
  });

  test('closing the share sheet sends nothing: focus stays on the button, no text area appears', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'share', { value: () => Promise.reject(new DOMException('closed', 'AbortError')), configurable: true });
    });
    await heldAndTyped(page);
    const ask = surface(page).getByRole('button', { name: ASK });
    await ask.click();
    await expect(ask).toBeFocused();
    await expect(surface(page).getByRole('textbox', { name: 'A summary you can send to someone you trust' })).toHaveCount(0);
  });
});

/** The screen on show: the render root's one child, which carries `data-ss-step` (the render root `#ss-root` carries the look). */
const screenOf = (page: Page) => page.locator('[data-ss-screen]').first();

/** The lean room page with the dates answered: a step part-way through, so a change of look has something to keep. Returns the step's id. */
async function midFlow(page: Page): Promise<string> {
  await openHotel(page);
  await personaliseAs(page, 'lean');
  await driveTo(page, 'hold'); // dates, nights and guests answered; the room page is up, "Hold this room" not pressed
  const step = await screenOf(page).getAttribute('data-ss-step');
  expect(step, 'the screen names its step').toBeTruthy();
  return step ?? '';
}

const finishesTheBooking = async (page: Page): Promise<void> => {
  const seen = await driveTo(page, 'result');
  expect(seen.at(-1) ?? '', 'the last screen is the booked one').toMatch(TITLE.booked);
};

test.describe('S-50 Change a setting mid-flow', () => {
  test('My settings changes the look, keeps the step and the answers, says what changed, and the h1 takes focus', async ({ page }) => {
    const model = await watchModel(page);
    const step = await midFlow(page);
    const dialog = await openSettings(page);
    await dialog.getByRole('button', { name: 'Change How this page looks' }).click();
    await expect(dialog.getByRole('radio', { name: 'Standard' })).toBeFocused(); // the disclosure puts focus on the control it opened
    await page.keyboard.press('ArrowRight');
    const large = dialog.getByRole('radio', { name: 'Large and simple' });
    await expect(large).toBeChecked();
    await expect(large).toBeFocused();
    await expect(dialog.locator('.ss-prefs-changed')).toHaveText('Changed: how this page looks is now Large and simple. Your answers are kept.');
    await expect(surface(page)).toHaveAttribute('data-ss-mode', 'large-simple'); // the page behind is redrawn at once
    await dialog.getByRole('button', { name: 'Done' }).click();
    await expect(preferences(page)).toHaveCount(0);
    await expectFocusOnScreenHeading(page); // the redrawn page's h1, not the button that opened the dialog
    await expect(screenOf(page)).toHaveAttribute('data-ss-step', step); // the same step, not the first one
    await finishesTheBooking(page); // the answers were kept: the rooms for the typed dates are offered and the booking goes through
    expect(model.calls(), 'requests to /llm/').toBe(0);
  });

  test('the change is remembered: after a reload the same press shows the page in the new look', async ({ page }) => {
    await midFlow(page);
    const dialog = await openSettings(page);
    await dialog.getByRole('button', { name: 'Change How this page looks' }).click();
    await page.keyboard.press('ArrowRight');
    await expect(dialog.getByRole('radio', { name: 'Large and simple' })).toBeChecked();
    await dialog.getByRole('button', { name: 'Done' }).click();
    await page.reload({ waitUntil: 'networkidle' });
    // The first paint is the plain launcher, no engine yet (PF-07): the saved settings are applied by the press, with no onboarding.
    await expect(launcher(page)).toBeVisible({ timeout: 20_000 });
    expect(await controllerState(page), 'no engine, so no controller before the press').toBe('absent');
    await launcher(page).click();
    await expect(surface(page).getByRole('heading', { level: 1 })).toBeVisible({ timeout: 20_000 });
    await expect(surface(page)).toHaveAttribute('data-ss-mode', 'large-simple');
    await expectFocusOnScreenHeading(page);
  });
});

test.describe('S-51 Pause and show original', () => {
  test('Show original is one press away; Back to my version returns to the same step, and the booking still goes through', async ({ page }) => {
    const model = await watchModel(page);
    const step = await midFlow(page);
    await stripButton(page, STRIP.original).click();
    await expect(originalMain(page)).toBeVisible();
    await expect(surface(page)).toBeHidden();
    await expect(originalMain(page).getByRole('heading', { level: 1 }).first()).toBeFocused(); // flow.md S-51: focus the original h1
    await expect(strip(page).getByRole('status')).toHaveText(NOTE.paused);
    expect(await controllerState(page)).toBe('paused');
    await stripButton(page, STRIP.resume).click();
    await expect(surface(page).getByRole('heading', { level: 1 })).toBeVisible({ timeout: 20_000 });
    await expect(originalMain(page)).toBeHidden();
    expect(await controllerState(page)).toBe('active');
    await expectFocusOnScreenHeading(page);
    await expect(screenOf(page)).toHaveAttribute('data-ss-step', step);
    await finishesTheBooking(page);
    expect(model.calls(), 'requests to /llm/').toBe(0);
  });
});

test.describe('S-52 Forget me', () => {
  test('it asks first, and "No, keep them" deletes nothing and returns focus to the button', async ({ page }) => {
    await openHotel(page);
    await personaliseAs(page, 'lean');
    const dialog = await openSettings(page);
    await dialog.getByRole('button', { name: 'Forget me' }).click();
    await expect(dialog.getByRole('heading', { name: 'Delete your settings?' })).toBeFocused(); // "No, keep them" comes first
    await expect(dialog.getByText('This deletes your settings on this site. It cannot be undone.')).toBeVisible();
    await dialog.getByRole('button', { name: 'No, keep them' }).click();
    await expect(dialog.getByRole('button', { name: 'Forget me' })).toBeFocused();
    expect(await profileDbExists(page)).toBe(true);
    expect(await controllerState(page)).toBe('active');
    await expect(surface(page)).toBeVisible();
  });

  test('"Yes, delete my settings" shows the original page, focuses its h1 and says "Your settings were deleted."', async ({ page }) => {
    const model = await watchModel(page);
    await openHotel(page);
    await personaliseAs(page, 'lean');
    const dialog = await openSettings(page);
    await dialog.getByRole('button', { name: 'Forget me' }).click();
    await dialog.getByRole('button', { name: 'Yes, delete my settings' }).click();
    await expect(preferences(page)).toHaveCount(0);
    await expect(originalMain(page)).toBeVisible();
    await expect(surface(page)).toBeHidden();
    await expect(originalMain(page).getByRole('heading', { level: 1 }).first()).toBeFocused(); // closed first, so the original h1 ends up focused
    await expect(strip(page).getByRole('status')).toHaveText(NOTE.forgot);
    await expect(stripButton(page, STRIP.open)).toBeVisible();
    expect(await controllerState(page)).toBe('none');
    expect(await profileDbExists(page)).toBe(false);
    expect(model.calls(), 'requests to /llm/').toBe(0);
  });
});
