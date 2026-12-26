/**
 * A dialog whose accept opens a browser window is marked data-ss-real-gesture (shell-hook.txt item 8): a browser opens a
 * window only for a real tap, click or key, so voice and the head pointer must skip it. Without the flag, no mark.
 */
import { expect, test } from '@playwright/test';
import type { FixtureSpec } from './fixture/entry';
import type { DialogRequest } from '../../src/catalog/ss-dialog-presenter';
import { openFixture } from './harness';

const REQUEST: Omit<DialogRequest, 'opener'> = {
  heading: 'Open Seabreeze Hotel in a new window?',
  paragraphs: ['It opens hotel.example.'],
  declineLabel: 'Stay here',
  acceptLabel: 'Open the window',
};

const SPECS: readonly FixtureSpec[] = [{ tag: 'ss-dialog-presenter' }];

for (const [realGesture, marked] of [[true, true], [false, false], [undefined, false]] as const) {
  test(`realGesture ${String(realGesture)}: the dialog ${marked ? 'carries' : 'does not carry'} data-ss-real-gesture`, async ({ page }, testInfo) => {
    await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
    await page.evaluate((r) => window.ssFixture.present(r), { ...REQUEST, ...(realGesture === undefined ? {} : { realGesture }) });
    await expect(page.getByRole('dialog')).toBeVisible();
    expect(await page.evaluate(() => document.querySelector('ss-dialog-presenter dialog')?.hasAttribute('data-ss-real-gesture'))).toBe(marked);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => window.ssFixture.decisions)).toEqual(['decline']);
  });
}
