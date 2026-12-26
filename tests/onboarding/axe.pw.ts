/**
 * Accessibility of every screen the control surface draws, in three engines: axe with 0 violations and 0 incomplete
 * in each mode (lean, large-simple, one-step) and theme (light, dark, high-contrast, OS dark, forced colours); the
 * accessibility tree of the main screens; reflow at 320 px; no animation.
 * Run: npx playwright test -c tests/onboarding/playwright.config.ts axe
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { GOOD_POINTER, MODES, THEMES, finish, load, playTapCheck, press, setLook, toSummary } from './helpers';
import type { Mode } from './helpers';

type Screen =
  | 'strip-none'
  | 'strip-saved'
  | 'strip-active'
  | 'strip-paused'
  | 'choose'
  | 'pace'
  | 'pick'
  | 'tune'
  | 'tune-run'
  | 'tuned'
  | 'summary'
  | 'prefs'
  | 'prefs-open'
  | 'prefs-tune'
  | 'forget'
  | 'why';
const SCREENS: readonly Screen[] = [
  'strip-none',
  'strip-saved',
  'strip-active',
  'strip-paused',
  'choose',
  'pace',
  'pick',
  'tune',
  'tune-run',
  'tuned',
  'summary',
  'prefs',
  'prefs-open',
  'prefs-tune',
  'forget',
  'why',
];

/** Gets the page onto `screen`, the visitor's chosen mode being `mode`; `look` sets the page's own look at the right moment. */
async function reach(page: Page, screen: Screen, mode: Mode, look: () => Promise<void>): Promise<void> {
  switch (screen) {
    case 'strip-none':
      return look();
    case 'strip-saved':
      await finish(page, mode);
      await page.reload();
      await page.evaluate(() => window.ssTest.ready);
      return look();
    case 'strip-active':
      await finish(page, mode);
      return look();
    case 'strip-paused':
      await finish(page, mode);
      await press(page, 'Show original');
      return look();
    case 'choose':
      await look();
      return press(page, 'Personalise this site');
    case 'pace':
      await look();
      await press(page, 'Personalise this site');
      return press(page, /^Large and simple/);
    case 'pick':
      await look();
      await press(page, 'Personalise this site');
      return press(page, 'Choose from a list instead');
    case 'tune':
    case 'tune-run':
    case 'tuned':
      await look();
      await press(page, 'Personalise this site');
      await press(page, /^Standard/);
      if (screen === 'tune') return;
      if (screen === 'tune-run') return press(page, 'Start');
      return playTapCheck(page, GOOD_POINTER);
    case 'summary':
      await look();
      return toSummary(page, mode, GOOD_POINTER); // the fullest summary: a measured button size
    case 'why':
      await finish(page, mode);
      await look();
      return press(page, 'Why this screen');
    case 'prefs':
    case 'prefs-open':
    case 'prefs-tune':
    case 'forget':
      await finish(page, mode);
      await look();
      await press(page, 'My settings');
      if (screen === 'forget') await press(page, 'Forget me');
      if (screen === 'prefs-open') {
        // Every line's control open at once: the most the panel ever shows. The page is made tall enough that the dialog
        // does not scroll: axe moves a scrolling dialog while it runs, and the headings it has scrolled out of the
        // scrollport come back "partially obscured" in WebKit (a harness effect: the contrast is the same on the screen).
        await page.setViewportSize({ width: 1280, height: 3200 });
        for (const line of ['How this page looks', 'Language', 'Button size', 'Share my look', 'Remember on this device']) await press(page, `Change ${line}`);
        await page.evaluate(() => void ((document.querySelector('dialog[open]') as HTMLElement).scrollTop = 0));
      }
      if (screen === 'prefs-tune') {
        await press(page, 'Change Button size');
        await press(page, 'Check how I tap again');
      }
  }
}

const clean = { violations: [], incomplete: [] };

for (const screen of SCREENS) {
  test.describe(`axe on ${screen}`, () => {
    for (const mode of MODES) {
      for (const theme of THEMES) {
        test(`0 violations, 0 incomplete (${mode}, ${theme})`, async ({ page }) => {
          await load(page);
          await reach(page, screen, mode, () => setLook(page, mode, theme));
          expect(await page.evaluate(() => window.ssTest.runAxe())).toEqual(clean);
        });
      }
      test(`OS dark preference, no explicit theme (${mode})`, async ({ page }) => {
        await page.emulateMedia({ colorScheme: 'dark' });
        await load(page);
        await reach(page, screen, mode, () => setLook(page, mode, null));
        expect(await page.evaluate(() => window.ssTest.runAxe())).toEqual(clean);
      });
      test(`forced colours (${mode})`, async ({ page }) => {
        await page.emulateMedia({ forcedColors: 'active' });
        await load(page);
        await reach(page, screen, mode, () => setLook(page, mode, null));
        expect(await page.evaluate(() => window.ssTest.runAxe())).toEqual(clean);
      });
    }
  });
}

test.describe('aria snapshots', () => {
  // Snapshot updated 2026-12-24: while the shaped page shows, the strip also offers "Why this screen" (between My settings and
  // Show original). An intended addition, not a regression.
  test('header strip in each state', async ({ page }) => {
    await load(page);
    await expect(page.locator('#site-header')).toMatchAriaSnapshot(`
      - banner:
        - paragraph: Seabreeze fixture
        - button "Personalise this site"
        - status
    `);
    await finish(page);
    await expect(page.locator('#site-header')).toMatchAriaSnapshot(`
      - banner:
        - paragraph: Seabreeze fixture
        - button "My settings"
        - button "Why this screen"
        - button "Show original"
        - status
    `);
    await press(page, 'Show original');
    await expect(page.locator('#site-header')).toMatchAriaSnapshot(`
      - banner:
        - paragraph: Seabreeze fixture
        - button "My settings"
        - button "Back to my version"
        - status
    `);
    await page.reload();
    await page.evaluate(() => window.ssTest.ready);
    await expect(page.locator('#site-header')).toMatchAriaSnapshot(`
      - banner:
        - paragraph: Seabreeze fixture
        - button "Use my settings"
        - status
    `);
  });

  test('the first question puts Screen reader friendly first', async ({ page }) => {
    await load(page);
    await press(page, 'Personalise this site');
    await expect(page.locator('ss-onboard')).toMatchAriaSnapshot(`
      - dialog "Personalise this site":
        - heading "Which is easier for you?" [level=1]
        - paragraph: Pick the one that feels better. You can change it later.
        - list:
          - listitem:
            - button "Screen reader friendly Plain headings and lists, in reading order."
          - listitem:
            - button "Standard Everything on one page with clear headings."
          - listitem:
            - button "Large and simple Big buttons, few at a time, plain words."
        - button "Choose from a list instead"
        - button "Cancel"
    `);
  });

  // Snapshot updated 2026-12-24 (NEW-15): the summary gained a Language line after the look, and the share line's hint now says the
  // language is sent with the look's name (the preset tag carries the locale). Both are intended changes, not regressions.
  test('the summary has a Change beside each line', async ({ page }) => {
    await load(page);
    await toSummary(page, 'one-step');
    await expect(page.locator('ss-onboard')).toMatchAriaSnapshot(`
      - dialog "Personalise this site":
        - heading "Check your settings" [level=1]
        - paragraph: Nothing is saved until you use these settings.
        - term: How this page looks
        - definition:
          - text: One step at a time One question per screen with a quick check before booking.
          - button "Change How this page looks"
        - term: Language
        - definition:
          - text: "English The language the pages are shown in. It is your choice: it is not read from your browser."
          - button "Change Language"
        - term: Share my look
        - definition:
          - text: Yes Only the name of your look and your language are sent, and only when you can see it. Nothing else leaves this device.
          - button "Change Share my look"
        - term: Remember on this device
        - definition:
          - text: Yes Kept on this device, locked. It is not sent anywhere.
          - button "Change Remember on this device"
        - button "Use these settings"
        - button "Cancel"
    `);
  });

  // Snapshot updated 2026-12-24 (NEW-15): My settings gained a Language line (a native list as its editor) between the look and the button size.
  test('My settings and the Forget me question', async ({ page }) => {
    await load(page);
    await finish(page, 'one-step');
    await press(page, 'My settings');
    await expect(page.locator('ss-preferences')).toMatchAriaSnapshot(`
      - dialog "My settings":
        - heading "My settings" [level=1]
        - paragraph: This is what this site remembers about how you like it. It stays on this device.
        - status
        - term: How this page looks
        - definition:
          - text: One step at a time You chose this.
          - button "Change How this page looks"
        - term: Language
        - definition:
          - text: English You chose this.
          - button "Change Language"
        - term: Button size
        - definition:
          - text: Standard sizes You have not measured.
          - button "Change Button size"
        - term: Share my look
        - definition:
          - text: Yes You chose this.
          - button "Change Share my look"
        - term: Remember on this device
        - definition:
          - text: Kept on this device You chose this.
          - button "Change Remember on this device"
        - term: Last changed
        - paragraph: Your settings stay on this device and are scrambled with a key your browser holds, so they cannot be read as plain text. That does not protect them from someone who can use this browser while you are away. On a shared computer, choose Don't remember on this device.
        - button "Forget me"
        - button "Done"
    `);
    await press(page, 'Forget me');
    await expect(page.locator('ss-preferences')).toMatchAriaSnapshot(`
      - dialog "My settings":
        - heading "Delete your settings?" [level=1]
        - paragraph: This deletes your settings on this site. It cannot be undone.
        - button "No, keep them"
        - button "Yes, delete my settings"
    `);
  });
});

// WCAG 1.4.10: no sideways scroll at 320 px for the screens a visitor with low vision meets.
for (const mode of MODES) {
  test(`reflow at 320 px: question, summary and My settings (${mode})`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await load(page);
    await setLook(page, mode, 'light');
    const sideways = (): Promise<{ page: boolean; dialog: boolean }> =>
      page.evaluate(() => {
        const doc = document.documentElement;
        const dialog = document.querySelector('dialog[open]');
        return { page: doc.scrollWidth > doc.clientWidth, dialog: dialog !== null && dialog.scrollWidth > dialog.clientWidth };
      });
    await press(page, 'Personalise this site');
    expect(await sideways()).toEqual({ page: false, dialog: false });
    await press(page, /^Standard/);
    expect(await sideways()).toEqual({ page: false, dialog: false }); // the tap check
    await press(page, 'Start');
    expect(await sideways()).toEqual({ page: false, dialog: false }); // the circles, at the width of a phone
    await press(page, 'Skip');
    expect(await sideways()).toEqual({ page: false, dialog: false });
    await press(page, 'Use these settings');
    await press(page, 'My settings');
    expect(await sideways()).toEqual({ page: false, dialog: false });
    for (const line of ['How this page looks', 'Language', 'Button size', 'Share my look', 'Remember on this device']) await press(page, `Change ${line}`);
    expect(await sideways()).toEqual({ page: false, dialog: false });
  });
}

test('nothing animates, with or without a reduced-motion preference', async ({ page }) => {
  for (const reducedMotion of ['no-preference', 'reduce'] as const) {
    await page.emulateMedia({ reducedMotion });
    await load(page);
    await press(page, 'Personalise this site');
    expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
  }
});
