/**
 * ss-undo: a visible Undo for a reversible write (A-081, flow.md S-11). One real button that carries the flow
 * action, so a press reaches the shell as an ordinary tap. axe in every mode and theme, the accessibility tree,
 * the keyboard path, and the target size of the mode.
 */
import { expect, test } from '@playwright/test';
import type { FixtureSpec } from '../../packages/core/test/catalog/fixture/entry';
import { axeMatrix, EXPECTED, MODES, openFixture, reflowMatrix } from '../../packages/core/test/catalog/harness';

const SPECS: readonly FixtureSpec[] = [
  { tag: 'ss-heading', attrs: { level: '1', text: 'Your details' } },
  { tag: 'p', text: 'Your room is held until 14:32.' },
  { tag: 'ss-undo', attrs: { label: 'Undo', action: 'release_hold' } },
];

axeMatrix(SPECS);
reflowMatrix(SPECS);

test('accessibility tree: one button named by its visible text', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  await expect(page.locator('ss-undo')).toMatchAriaSnapshot('- button "Undo"');
});

test('keyboard: Tab reaches Undo, Enter and Space press it, and the press names the flow action', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  await page.evaluate(() => {
    const seen: string[] = [];
    Reflect.set(window, 'pressed', seen);
    document.addEventListener('click', (e) => {
      const name = (e.target as Element).closest('ss-button[data-ss-action]')?.getAttribute('data-ss-action');
      if (name != null) seen.push(name);
    });
  });
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Undo' })).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Space');
  expect(await page.evaluate(() => Reflect.get(window, 'pressed') as string[])).toEqual(['release_hold', 'release_hold']);
});

test('it stays: no timer takes the button away (WCAG 2.2.1)', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  await page.waitForTimeout(1500);
  await expect(page.getByRole('button', { name: 'Undo' })).toBeVisible();
});

test('changing the label or action updates the one button', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  await page.locator('ss-undo').evaluate((host) => {
    host.setAttribute('label', 'Release the room');
    host.setAttribute('action', 'release_other');
  });
  await expect(page.getByRole('button')).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Release the room' })).toBeVisible();
  await expect(page.locator('ss-undo ss-button')).toHaveAttribute('data-ss-action', 'release_other');
});

for (const mode of MODES) {
  test(`the button is at least the mode's target size (${mode})`, async ({ page }, testInfo) => {
    await openFixture(page, testInfo, { mode, theme: 'light', specs: SPECS });
    const box = await page.getByRole('button', { name: 'Undo' }).boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(EXPECTED[mode].target - 0.5);
  });
}
