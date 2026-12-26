/**
 * The keyboard adapter and the intent bus on the real catalog, in Chromium, Firefox and WebKit:
 * a held Enter makes one click, native keys are never prevented, digits move focus (and never
 * press), Taps carry the right modality, and an intent presses the real control.
 * Run: npx playwright test -c packages/core/test/input/playwright.config.ts
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

const url = (dir: string): string => encodeURI(`file://${dir.startsWith('/') ? '' : '/'}${dir.replaceAll('\\', '/')}/fixture/index.html`);
test.beforeEach(async ({ page }, info) => {
  await page.goto(url(info.project.testDir));
});

const state = (page: Page) =>
  page.evaluate(() => ({
    taps: window.ssInput.taps.map((t) => ({ action: t.action, via: t.via, values: t.values ?? null })),
    clicks: { ...window.ssInput.clicks },
    keys: [...window.ssInput.keys],
    active: window.ssInput.activeId(),
  }));
const focusOn = (page: Page, label: string) => page.getByRole('button', { name: label }).focus();

test('a held Enter on a screen button makes exactly one click', async ({ page }) => {
  await focusOn(page, 'Continue');
  for (let i = 0; i < 5; i++) await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  const s = await state(page);
  expect(s.clicks.shaped).toBe(1);
  // A radio list with no row checked reports '' (valuesIn, D-129: the shell can then say the page needs an answer); the fixture's `floor` list is one.
  expect(s.taps).toEqual([{ action: '$flow.continue', via: 'keyboard', values: { floor: '' } }]);
});

test('the same held Enter on a button outside the adapter clicks again and again (the baseline the guard removes)', async ({ page }) => {
  await page.locator('#plain-button').focus();
  for (let i = 0; i < 5; i++) await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  expect((await state(page)).clicks.plain).toBeGreaterThan(1);
});

test('a held Space makes exactly one click, on release', async ({ page }) => {
  await focusOn(page, 'Continue');
  for (let i = 0; i < 5; i++) await page.keyboard.down(' ');
  expect((await state(page)).clicks.shaped).toBe(0);
  await page.keyboard.up(' ');
  expect((await state(page)).clicks.shaped).toBe(1);
});

test('native keys are never prevented: Tab, Shift+Tab, arrows, Escape, letters, Home and End', async ({ page }) => {
  await focusOn(page, 'Back');
  for (const k of ['Tab', 'Shift+Tab', 'ArrowDown', 'ArrowLeft', 'Escape', 'a', 'Home', 'End', 'PageDown']) await page.keyboard.press(k);
  const keys = (await state(page)).keys;
  expect(keys.length).toBeGreaterThanOrEqual(9);
  expect(keys.filter((k) => k.endsWith('!'))).toEqual([]);
});

test('Tab still walks every control in reading order', async ({ page }) => {
  await focusOn(page, 'Choose room 1');
  await page.keyboard.press('Tab');
  expect((await state(page)).active).toBe('Choose room 2');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  expect((await state(page)).active).toBe('INPUT'); // the note field
});

test('digits move focus to the option and never press it; Enter then chooses', async ({ page }) => {
  await focusOn(page, 'Choose room 1');
  await page.keyboard.press('3');
  let s = await state(page);
  expect(s.active).toBe('Choose room 3');
  expect(s.taps).toEqual([]);
  expect(s.keys).toEqual(['3!']);
  await page.keyboard.press('Enter');
  s = await state(page);
  expect(s.taps).toEqual([{ action: '$flow.choose', via: 'keyboard', values: { room: 'r3' } }]);
});

test('a digit with no such option passes, and a digit outside a choice group passes', async ({ page }) => {
  await focusOn(page, 'Choose room 1');
  await page.keyboard.press('9');
  expect((await state(page)).active).toBe('Choose room 1');
  expect((await state(page)).keys).toEqual(['9']);
  await page.locator('#note').focus();
  await page.keyboard.press('2');
  await expect(page.locator('#note')).toHaveValue('2');
  await focusOn(page, 'Continue');
  await page.keyboard.press('2');
  expect((await state(page)).active).toBe('Continue');
});

test('in a list of immediate buttons a digit moves focus and presses nothing', async ({ page }) => {
  await focusOn(page, 'Meal 1');
  await page.keyboard.press('3');
  const s = await state(page);
  expect(s.active).toBe('Meal 3');
  expect(s.taps).toEqual([]);
});

test('in a radio list a digit moves focus to the radio and does not check it', async ({ page }) => {
  await page.getByRole('radio', { name: 'Floor 1' }).focus();
  await page.keyboard.press('3');
  await expect(page.getByRole('radio', { name: 'Floor 3' })).toBeFocused();
  await expect(page.getByRole('radio', { name: 'Floor 3' })).not.toBeChecked();
  await page.keyboard.press('ArrowUp'); // the native radio keys still work from there
  await expect(page.getByRole('radio', { name: 'Floor 2' })).toBeChecked();
  expect((await state(page)).taps).toEqual([]);
});

test('a pointer press is labelled touch, a key press keyboard', async ({ page }) => {
  await page.getByRole('button', { name: 'Back' }).click();
  await focusOn(page, 'Continue');
  await page.keyboard.press('Enter');
  expect((await state(page)).taps.map((t) => t.via)).toEqual(['touch', 'keyboard']);
});

test('an intent presses the real control: choose 2 by voice, then back', async ({ page }) => {
  const r = await page.evaluate(() => window.ssInput.emit({ kind: 'choose', n: 2 }, 'voice'));
  expect(r).toEqual({ ok: true, tap: true });
  await page.evaluate(() => window.ssInput.emit({ kind: 'back' }, 'head'));
  expect((await state(page)).taps).toEqual([
    { action: '$flow.choose', via: 'voice', values: { room: 'r2' } },
    { action: '$flow.back', via: 'head', values: null },
  ]);
  expect(await page.evaluate(() => window.ssInput.emit({ kind: 'choose', n: 7 }, 'voice'))).toEqual({ ok: false, reason: 'no-target' });
});

test('activate presses the focused control, else the primary button', async ({ page }) => {
  await focusOn(page, 'Back');
  await page.evaluate(() => window.ssInput.emit({ kind: 'activate' }, 'switch'));
  await page.locator('h1').focus();
  await page.evaluate(() => window.ssInput.emit({ kind: 'activate' }, 'switch'));
  expect((await state(page)).taps.map((t) => t.action)).toEqual(['$flow.back', '$flow.continue']);
});
