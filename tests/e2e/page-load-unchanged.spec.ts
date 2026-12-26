/**
 * T-853 (design-doc §32, gap A-100; the automated half of tests/sr/page-load.vo.spec.ts): the first contact. What a screen reader
 * meets when the hotel's home page loads is the page the site wrote, plus two documented additions: SHAPESHIFT's header strip and the home
 * page's "Book in your own way" chooser region (D-94; the site's own section, un-hidden by script, `#shaped`). Read from the
 * accessibility tree, so it holds with any screen reader and needs no Mac:
 *   - the page's accessibility tree with the strip taken out is the tree with SHAPESHIFT switched off (`?shapeshift=off`)
 *   - the header slot adds one control ("Personalise this site"), a plain button made with no engine (PF-07: shaped-launcher.js); nothing else is in it
 *   - focus stays where it was (the body), the title and language are the same, and SHAPESHIFT adds no words to a live region (the page's own chat does, with it off too)
 * Chromium only (the tree text is the same in every engine; the engines are covered by the gate). No model call.
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { chat } from '../support/assistant';
import { START_PATH, watchModel } from '../support/gate';
import { launcher, STRIP } from '../support/personalise';

test.skip(({ browserName }) => browserName !== 'chromium', 'one engine here; the tree is the same in every engine');

interface Load {
  readonly tree: string;
  readonly title: string;
  readonly lang: string;
  readonly active: string;
  readonly live: string[];
  /** The words in the header slot's elements. */
  readonly slot: string[];
}

/** The page after load, the assistant mounted (the runtime adds its chat to every visit, with or without SHAPESHIFT). */
async function load(page: Page, query: string, { hideStrip }: { hideStrip: boolean }): Promise<Load> {
  await page.goto(`${START_PATH}${query}`, { waitUntil: 'networkidle' });
  await expect(chat(page).input).toBeVisible({ timeout: 30_000 });
  if (query === '') await expect(launcher(page)).toBeVisible({ timeout: 20_000 });
  // The two additions are taken out of the tree by style, not removed: what is left is the page without them.
  if (hideStrip) {
    for (const addition of ['#ss-header-slot', '#shaped']) await page.locator(addition).evaluate((el) => el.style.setProperty('display', 'none', 'important'));
  }
  return {
    tree: await page.locator('body').ariaSnapshot(),
    title: await page.title(),
    lang: await page.evaluate(() => document.documentElement.lang),
    active: await page.evaluate(() => document.activeElement?.tagName ?? ''),
    live: await page.evaluate(() =>
      Array.from(document.querySelectorAll('[role="status"], [role="alert"], [aria-live]'))
        .filter((el) => el.id !== 'ss-header-slot') // the slot is checked on its own below: it holds the launcher's one button
        .map((el) => (el.textContent ?? '').trim())
        .filter((text) => text !== ''),
    ),
    slot: await page.evaluate(() => Array.from(document.querySelectorAll('#ss-header-slot *')).map((el) => (el.textContent ?? '').trim()).filter((text) => text !== '')),
  };
}

test('first contact: the page a screen reader meets is the site\'s own page plus the Personalise button', async ({ page }) => {
  const model = await watchModel(page);
  const without = await load(page, '?shapeshift=off', { hideStrip: false });
  const withStrip = await load(page, '', { hideStrip: false });
  const withStripHidden = await load(page, '', { hideStrip: true });

  expect(without.tree, 'the kill-switch page has no strip button').not.toContain(STRIP.open);
  expect(withStrip.tree, 'the page with SHAPESHIFT has the strip button').toContain(STRIP.open);
  expect(withStrip.tree, 'the chooser region is the second addition (D-94)').toContain('Book in your own way');
  expect(without.tree, 'the kill-switch page has no chooser region').not.toContain('Book in your own way');
  expect(withStripHidden.tree, 'the page minus the strip and the chooser is the page the site wrote, in the accessibility tree').toBe(without.tree);
  expect(withStrip.title, 'the title is the site\'s').toBe(without.title);
  expect(withStrip.lang, 'the language is the site\'s').toBe(without.lang);
  expect(withStrip.active, 'focus is not moved on load').toBe(without.active);
  // The runtime's own chat says "The assistant is connected" on every visit, with SHAPESHIFT or without it: SHAPESHIFT adds no line to what the page already says.
  expect(withStrip.live, 'SHAPESHIFT writes no words into a live region on load').toEqual(without.live);
  expect(without.slot, 'the kill-switch page has an empty slot').toEqual([]);
  expect(withStrip.slot, 'the slot holds the one plain button and nothing else on load').toEqual([STRIP.open]);
  expect(model.calls(), 'requests to /llm/').toBe(0);
});

test('negative control: anything else added to the page is seen', async ({ page }) => {
  const without = await load(page, '?shapeshift=off', { hideStrip: false });
  const hidden = await load(page, '', { hideStrip: true });
  await page.evaluate(() => {
    const extra = document.createElement('p');
    extra.textContent = 'An addition nobody documented';
    document.querySelector('main')?.append(extra);
  });
  expect(await page.locator('body').ariaSnapshot(), 'a third addition changes the tree').not.toBe(without.tree);
  expect(hidden.tree, 'and the two documented ones alone do not').toBe(without.tree);
});
