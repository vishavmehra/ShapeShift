/**
 * The visitor control surface on the hotel's home page (flow.md S-01, S-50 to S-52): the header strip ("Personalise this site",
 * "My settings", "Show original", "Back to my version"), the onboarding dialog and the "My settings" dialog. Located by role and
 * accessible name, each inside its own element, so the page's mode chooser (which has a "Standard" button of its own) is never
 * matched by mistake. Written against tests/onboarding/onboarding.pw.ts, which proves the same steps on a fixture.
 */
import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { BOOT_MS } from './assistant';
import { START_PATH, surface } from './gate';
import type { Mode } from './gate';
import { TODAY } from './hotel';

/** The strip's buttons by name (core copy personalise.*). */
export const STRIP = {
  open: 'Personalise this site',
  use: 'Use my settings',
  settings: 'My settings',
  original: 'Show original',
  resume: 'Back to my version',
} as const;

/** What the strip's one live line says (core copy personalise.*). */
export const NOTE = {
  forgot: 'Your settings were deleted.',
  paused: 'Showing the original page. Your settings are not lost.',
  resumed: 'Back to your version.',
} as const;

/** The three controls of the strip live in this element. */
export const strip = (page: Page): Locator => page.locator('ss-personalise-button');
/**
 * The one press that starts everything. At first paint it is the plain button of shaped-launcher.js (no engine yet, PF-07: a visit that has
 * chosen nothing loads no SHAPESHIFT code); the press loads the engine, the real strip takes the slot and does what was pressed, the
 * onboarding for a new visitor and the saved look for a returning one. Afterwards, in state "none", the strip's own button has the same
 * name in the same slot, so this locator holds before and after.
 */
export const launcher = (page: Page): Locator => page.locator('#ss-header-slot').getByRole('button', { name: STRIP.open, exact: true });
export const stripButton = (page: Page, name: string): Locator => strip(page).getByRole('button', { name, exact: true });
export const onboarding = (page: Page): Locator => page.locator('ss-onboard');
export const preferences = (page: Page): Locator => page.locator('ss-preferences');

/** The page's own `<main>`: shown while the original is on, hidden while a shaped screen is. */
export const originalMain = (page: Page): Locator => page.locator('#main');

/**
 * The hotel's home page at first paint: the plain "Personalise this site" button is up and no engine has loaded (PF-07). A test that
 * needs the real strip presses it first (`toSummary` and `personaliseAs` do). `clock: false` leaves time alone (a test that reads User Timing).
 */
export async function openHotel(page: Page, { clock = true }: { clock?: boolean } = {}): Promise<void> {
  // VERIFY IN WEBKIT: the fake clock breaks the sandbox's live audit there (see tests/support/gate.ts openInMode); WebKit keeps its own clock.
  if (clock && page.context().browser()?.browserType().name() !== 'webkit') await page.clock.install({ time: new Date(TODAY) });
  await page.goto(START_PATH, { waitUntil: 'networkidle' });
  await expect(launcher(page)).toBeVisible({ timeout: BOOT_MS });
}

/** The shell's first screen is up: a shaped h1 inside the render root. */
export const shapedScreenUp = (page: Page): Promise<void> =>
  expect(surface(page).getByRole('heading', { level: 1 })).toBeVisible({ timeout: BOOT_MS });

/** A press on a button of the onboarding dialog. */
export const choose = (page: Page, name: string | RegExp): Promise<void> => onboarding(page).getByRole('button', { name }).click();

/** "Personalise this site", the look chosen for `mode`, the tap check skipped: the dialog stands on its "Check your settings" summary. */
export async function toSummary(page: Page, mode: Mode): Promise<void> {
  await launcher(page).click();
  if (mode === 'lean') await choose(page, /^Standard/);
  else {
    await choose(page, /^Large and simple/);
    await choose(page, mode === 'one-step' ? /^One step at a time/ : /^Large and simple/);
  }
  await expect(onboarding(page).getByRole('heading', { name: 'Check how you tap' })).toBeFocused();
  await choose(page, 'Skip');
  await expect(onboarding(page).getByRole('heading', { name: 'Check your settings' })).toBeFocused();
}

/**
 * "Personalise this site" to the first shaped screen in `mode`, the way a visitor does it: choose the look, skip the tap check,
 * confirm the summary. Nothing here calls a model. The profile is saved on the device when this returns.
 */
export async function personaliseAs(page: Page, mode: Mode): Promise<void> {
  await toSummary(page, mode);
  await choose(page, 'Use these settings');
  await expect(onboarding(page)).toHaveCount(0);
  await shapedScreenUp(page);
}

/** The controller's state (`window.shapeshift`, api-contracts §9): none, saved, active, paused or off. "absent" before it is installed. */
export const controllerState = (page: Page): Promise<string> =>
  page.evaluate(() => (window as unknown as { shapeshift?: { state: string } }).shapeshift?.state ?? 'absent');

/** True while the profile database exists. Opening one that is not there starts an upgrade, which is aborted (as the onboarding fixture does). */
export const profileDbExists = (page: Page): Promise<boolean> =>
  page.evaluate(
    () =>
      new Promise<boolean>((resolve) => {
        const request = indexedDB.open('shapeshift-profile');
        let created = false;
        request.onupgradeneeded = () => {
          created = true;
          request.transaction?.abort();
        };
        request.onsuccess = () => {
          request.result.close();
          resolve(!created);
        };
        request.onerror = () => resolve(!created);
      }),
  );

/** "My settings" open, with focus on its h1. */
export async function openSettings(page: Page): Promise<Locator> {
  await stripButton(page, STRIP.settings).click();
  const dialog = preferences(page);
  await expect(dialog.getByRole('heading', { name: 'My settings' })).toBeFocused();
  return dialog;
}
