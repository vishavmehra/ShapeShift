/**
 * The catalog contract harness (T-375, docs/testing.md §5): for every row of components.ts, axe in every mode and theme,
 * forced colours, reflow at 320 px, the keyboard path (Tab order, no trap), the accessibility tree, and the rule that no
 * word on screen is a raw copy key (a missing key renders the key itself, "loud on screen and in tests": catalog-copy.ts).
 */
import { expect, test } from '@playwright/test';
import { axeMatrix, openFixture, reflowMatrix } from '../../packages/core/test/catalog/harness';
import { ROWS } from './components';

/** A copy key is dotted lower-case words with no space: nothing a visitor should ever read. */
const RAW_KEY = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$/;

for (const row of ROWS) {
  test.describe(row.tag, () => {
    axeMatrix(row.specs);
    reflowMatrix(row.specs);

    test('keyboard: Tab visits each stop in order and leaves the element, and Shift+Tab comes back (no trap)', async ({ page }, testInfo) => {
      await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: row.specs });
      await page.locator('ss-heading h1, h1').first().evaluate((h1) => (h1 as HTMLElement).focus?.());
      const inside = (): Promise<string | null> =>
        page.evaluate((tag) => {
          const active = document.activeElement;
          return active !== null && active.closest(tag) !== null ? active.tagName : null;
        }, row.tag);
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      const seen: (string | null)[] = [];
      for (let i = 0; i < row.tabStops.length; i += 1) {
        await page.keyboard.press('Tab');
        seen.push(await inside());
      }
      expect(seen, 'the Tab stops inside the element, in order').toEqual([...row.tabStops]);
      await page.keyboard.press('Tab');
      expect(await inside(), 'one Tab more leaves the element').toBeNull();
      await page.keyboard.press('Shift+Tab');
      expect(await inside(), 'Shift+Tab comes back to the last stop').toBe(row.tabStops[row.tabStops.length - 1]);
    });

    test('accessibility tree', async ({ page }, testInfo) => {
      await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: row.specs });
      await expect(page.locator(row.tag)).toMatchAriaSnapshot(row.aria);
    });

    test('no word on screen is a raw copy key (a key missing from the copy table renders as the key)', async ({ page }, testInfo) => {
      await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: row.specs });
      const words = await page.locator(row.tag).evaluate((root) => {
        const found: string[] = [];
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
          if (node.parentElement?.closest('[hidden]') == null) found.push((node.textContent ?? '').trim());
        }
        for (const el of root.querySelectorAll('[aria-label],[label]')) found.push(el.getAttribute('aria-label') ?? el.getAttribute('label') ?? '');
        return found.filter(Boolean);
      });
      expect(words.filter((w) => RAW_KEY.test(w)), 'words that are copy keys').toEqual([]);
    });
  });
}
