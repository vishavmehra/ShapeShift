/**
 * Focus goes back to the control the visitor pressed (flow.md §14), also when the pointer press did not focus it.
 * WebKit (Safari, iOS) does not focus a button on a mouse click or a tap, so `document.activeElement` is <body> when the
 * dialog opens; the gate saw "inactive" after No and Esc (B9). Every other file here focuses the opener by script; this
 * one presses it with the mouse, as a visitor does, and asks the dialog for the answer from the button's own click handler.
 * The head pointer and the voice "confirm" end as a script click, which does not focus either: the same path.
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import type { FixtureSpec } from './fixture/entry';
import type { DialogRequest } from '../../src/catalog/ss-dialog-presenter';
import { MODES, openFixture } from './harness';

const CONFIRM: Omit<DialogRequest, 'opener'> = {
  heading: 'Book this room?',
  paragraphs: ['Garden room, 2 nights, ₹9,000. Non-refundable.'],
  declineLabel: 'No, go back',
  acceptLabel: 'Yes, book it',
};

const SPECS: readonly FixtureSpec[] = [
  { tag: 'ss-button', attrs: { label: 'Book Garden room', variant: 'primary' } },
  { tag: 'ss-button', attrs: { label: 'Other' } },
  { tag: 'ss-dialog-presenter' },
];

const trigger = (page: Page) => page.getByRole('button', { name: 'Book Garden room' });

/** Presses the trigger with the mouse; its click handler opens the dialog (as the shell's tap does); waits until it answers. */
async function pressAndOpen(page: Page): Promise<void> {
  await page.evaluate((request) => {
    document.querySelector('ss-button button')?.addEventListener('click', () => window.ssFixture.present(request));
  }, CONFIRM);
  await trigger(page).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.waitForFunction(() => document.querySelector('ss-dialog-presenter')?.armed === true);
}

for (const mode of MODES) {
  test.describe(`focus returns to the pressed control (${mode})`, () => {
    test.beforeEach(async ({ page }, testInfo) => {
      await openFixture(page, testInfo, { mode, theme: 'light', specs: SPECS });
      await pressAndOpen(page);
    });

    test('after No', async ({ page }) => {
      await page.getByRole('button', { name: 'No, go back' }).click();
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(trigger(page)).toBeFocused();
    });

    test('after Esc', async ({ page }) => {
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(trigger(page)).toBeFocused();
    });

    // The answer is yes; when the action then fails and the screen stays, the visitor is on the control they pressed.
    test('after Yes (the action fails and the screen stays)', async ({ page }) => {
      await page.getByRole('button', { name: 'Yes, book it' }).click();
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect.poll(() => page.evaluate(() => window.ssFixture.decisions)).toEqual(['accept']);
      await expect(trigger(page)).toBeFocused();
    });
  });
}

test('a removed trigger does not break closing', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  await pressAndOpen(page);
  await page.evaluate(() => document.querySelector('ss-button')?.remove());
  await page.getByRole('button', { name: 'No, go back' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.ssFixture.decisions)).toEqual(['decline']);
});

test('the last control pressed wins: pressing "Other" first, then the trigger, returns to the trigger', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  await page.getByRole('button', { name: 'Other' }).click();
  await pressAndOpen(page);
  await page.keyboard.press('Escape');
  await expect(trigger(page)).toBeFocused();
});

test('the screen heading had focus when the trigger was pressed: focus still returns to the trigger, not the heading', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  await page.evaluate(() => {
    const h1 = document.createElement('h1'); // a shaped screen puts focus on its h1 when it comes in (flow.md §14)
    h1.tabIndex = -1;
    h1.textContent = 'Your stay';
    document.body.prepend(h1);
    h1.focus();
  });
  await pressAndOpen(page);
  await page.keyboard.press('Escape');
  await expect(trigger(page)).toBeFocused();
});

test('opened with the keyboard (Enter on the focused trigger): focus returns to the trigger', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  await page.evaluate((request) => {
    document.querySelector('ss-button button')?.addEventListener('click', () => window.ssFixture.present(request));
  }, CONFIRM);
  await trigger(page).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.waitForFunction(() => document.querySelector('ss-dialog-presenter')?.armed === true);
  await page.getByRole('button', { name: 'No, go back' }).click();
  await expect(trigger(page)).toBeFocused();
});
