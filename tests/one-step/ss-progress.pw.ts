/**
 * ss-progress: "Step n of m" in words (A-042, accessibility.md §5.13). axe in every mode and theme, reflow, the
 * accessibility tree, and that it is plain text: no role, no live region, not in the tab order.
 */
import { expect, test } from '@playwright/test';
import type { FixtureSpec } from '../../packages/core/test/catalog/fixture/entry';
import { axeMatrix, openFixture, reflowMatrix } from '../../packages/core/test/catalog/harness';

const SPECS: readonly FixtureSpec[] = [
  { tag: 'ss-heading', attrs: { level: '1', text: 'How many nights?' } },
  { tag: 'ss-progress', attrs: { text: 'Step 2 of 7', 'data-ss-n': '2', 'data-ss-m': '7' } },
  { tag: 'p', text: 'Choose the number of nights.' },
];

axeMatrix(SPECS);
reflowMatrix(SPECS);

test('accessibility tree: the words are plain paragraph text right after the heading', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'one-step', theme: 'light', specs: SPECS });
  await expect(page.locator('main')).toMatchAriaSnapshot(`
    - heading "How many nights?" [level=1]
    - paragraph: Step 2 of 7
    - paragraph: Choose the number of nights.
  `);
});

test('it is words only: no live region, no role, no tab stop, and the text is what the caller resolved', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'one-step', theme: 'light', specs: SPECS });
  const facts = await page.locator('ss-progress').evaluate((host) => ({
    text: host.textContent,
    role: host.getAttribute('role'),
    live: host.querySelectorAll('[aria-live], [role="status"], [role="alert"]').length,
    tabbable: host.querySelectorAll('a, button, input, [tabindex]').length,
  }));
  expect(facts).toEqual({ text: 'Step 2 of 7', role: null, live: 0, tabbable: 0 });
});

test('changing the text updates the line in place (a new step on the same screen shell)', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  await page.locator('ss-progress').evaluate((host) => host.setAttribute('text', 'Step 3 of 7'));
  await expect(page.locator('ss-progress p')).toHaveText('Step 3 of 7');
  await expect(page.locator('ss-progress p')).toHaveCount(1);
});
