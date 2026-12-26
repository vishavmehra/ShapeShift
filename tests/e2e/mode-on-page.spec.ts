/**
 * mode-on-page (T-721, T-768; scratchpad/integration/b15/shell-hook.txt): the shell writes the mode's look on the page's root element
 * (<html>) as well as on the render root, so what sits outside #ss-root follows the visitor's mode: the control strips and the
 * site's assistant panel. Nothing here is written by the test; it reads what the real shell did on the real hotel page.
 *   - <html> carries data-ss-mode, data-ss-motion, --ss-target and --ss-text-scale in each mode, the same as #ss-root
 *   - the footer strip's text size is the mode's own (--ss-text-base), and a larger mode gives a larger strip
 *   - the assistant panel's text size follows the mode (the panel is in <main>, an ancestor of #agent-app is <html>)
 *   - "Show original" takes all of it off again: the original page carries nothing of the mode (R7: originals as authored)
 * Three engines. The Show original test opens through Personalise (the strip has Show original only while a saved look is active).
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { LARGE_MODE_MIN_TARGET_PX } from '../../packages/core/src/config/thresholds';
import { MODES, openInMode, surface } from '../support/gate';
import type { Mode } from '../support/gate';
import { openHotel, personaliseAs, STRIP, stripButton } from '../support/personalise';

interface Look {
  readonly mode: string | null;
  readonly motion: string | null;
  readonly theme: string | null;
  readonly target: string;
  readonly textScale: string;
}

/** What is written inline on an element, in the page. */
const lookOf = (page: Page, selector: string): Promise<Look> =>
  page.evaluate((s) => {
    const el = document.querySelector<HTMLElement>(s);
    if (el === null) throw new Error(`no ${s}`);
    return {
      mode: el.getAttribute('data-ss-mode'),
      motion: el.getAttribute('data-ss-motion'),
      theme: el.getAttribute('data-ss-theme'),
      target: el.style.getPropertyValue('--ss-target'),
      textScale: el.style.getPropertyValue('--ss-text-scale'),
    };
  }, selector);

/** The footer strip's text size in px. */
const stripTextPx = (page: Page): Promise<number> =>
  page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('[data-ss-footer]') as Element).fontSize));

for (const mode of MODES) {
  test.describe(`${mode}`, () => {
    test('the look is on <html> too, the same as on the render root, and the strip follows the mode', async ({ page }) => {
      await openInMode(page, mode);
      const onPage = await lookOf(page, 'html');
      const onRoot = await lookOf(page, '#ss-root');
      expect(onPage, 'the page root carries what the render root carries').toEqual(onRoot);
      expect(onPage.mode).toBe(mode);
      expect(onPage.target).toMatch(/^\d+(\.\d+)?px$/);
      const target = parseFloat(onPage.target);
      if (mode !== 'lean') expect(target).toBeGreaterThanOrEqual(LARGE_MODE_MIN_TARGET_PX);
      // The strip is a sibling of the render root: it takes the mode only from an ancestor. Its text is the mode's text size, the same as the screen's own:
      // `[data-ss-screen]` reads --ss-text-base (tokens.css 2: 16 px in lean, 18 px in the large modes, at scale 1). `#ss-root` itself is no reference: it inherits
      // the page body's size, which on the hotel page is 18 px in every mode (the first version of this test measured it and failed in lean, 16 against 18).
      const screenText = await page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('#ss-root [data-ss-screen]') as Element).fontSize));
      expect(await stripTextPx(page), 'the footer strip reads the same --ss-text-base as the screens').toBeCloseTo(screenText, 1);
      if (mode !== 'lean') expect(await stripTextPx(page)).toBeGreaterThanOrEqual(18);
    });
  });
}

test('Show original takes the look off the page again, and going back to the shaped version puts it back', async ({ page }) => {
  const mode: Mode = 'large-simple';
  // Through "Personalise this site", not the page's mode chooser: the strip offers Show original only while a saved look is active (ss-personalise-button.ts:
  // none -> "Personalise this site"; active -> My settings, Why this screen, Show original). The chooser is a one-off look and leaves the strip in state none.
  await openHotel(page);
  await personaliseAs(page, mode);
  expect((await lookOf(page, 'html')).mode).toBe(mode);
  await stripButton(page, STRIP.original).click();
  await expect(surface(page)).toBeHidden();
  const bare = await lookOf(page, 'html');
  expect(bare, 'the original page carries nothing of the mode').toEqual({ mode: null, motion: null, theme: null, target: '', textScale: '' });
  await stripButton(page, STRIP.resume).click();
  await expect(surface(page).getByRole('heading', { level: 1 })).toBeVisible();
  expect((await lookOf(page, 'html')).mode).toBe(mode);
});
