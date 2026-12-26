/**
 * D-111 / B-075 / SC 3.3.4 in a real browser: the shaped review shows the guest's own name and email, read from the
 * vault when the screen is drawn. The real renderer draws a review plan whose guest lines are `$vault.<field>` pointers
 * (fixture/review-entry.ts); the test looks at the DOM. The pointers are in the plan, the values are on their rows and
 * in no attribute, no title and no other text (R6), and axe finds nothing in any mode or theme.
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { MODES, THEMES, expectAxeClean, openFixture } from '../../packages/core/test/catalog/harness';

test.describe.configure({ timeout: 120_000 });

const GUEST = { name: 'Canary Quillon 8f3a', email: 'canary.8f3a@example.test' };

async function draw(page: Page, testInfo: Parameters<typeof openFixture>[1], mode: (typeof MODES)[number], theme: (typeof THEMES)[number] = 'light'): Promise<string> {
  await openFixture(page, testInfo, { mode, theme, specs: [] });
  return page.evaluate((g) => window.ssReview.draw(g), GUEST);
}

for (const mode of MODES) {
  test(`${mode}: the name and email are on their rows, under their own terms`, async ({ page }, testInfo) => {
    await draw(page, testInfo, mode);
    const review = page.locator('ss-review');
    await expect(review).toContainText(GUEST.name);
    await expect(review).toContainText(GUEST.email);
    // Each value sits with its term: "Name" then the name, "Email" then the email.
    const text = (await review.innerText()).replace(/\s+/g, ' ');
    expect(text).toMatch(new RegExp(`Name\\W+${GUEST.name}`));
    expect(text).toMatch(new RegExp(`Email\\W+${GUEST.email.replace('.', '\\.')}`));
    // The group has its own Change button, named by the group so it is unique on the screen.
    await expect(page.getByRole('button', { name: 'Change Guest details' })).toBeVisible();
  });

  test(`${mode}: the values are in the review text and nowhere else in the page`, async ({ page }, testInfo) => {
    const planText = await draw(page, testInfo, mode);
    expect(planText).toContain('$vault.guestName');
    expect(planText).toContain('$vault.guestEmail');
    expect(planText).not.toContain('Quillon');
    const where = await page.evaluate(() => {
      const found: string[] = [];
      for (const el of document.querySelectorAll('*')) {
        for (const a of el.getAttributeNames()) if ((el.getAttribute(a) ?? '').includes('Quillon') || (el.getAttribute(a) ?? '').includes('canary.8f3a')) found.push(`${el.tagName.toLowerCase()}[${a}]`);
      }
      if (document.title.includes('Quillon')) found.push('title');
      if (location.href.includes('Quillon') || location.hash.includes('canary')) found.push('url');
      return found;
    });
    expect(where).toEqual([]);
    // The text appears once per value: on its row, not repeated in a hidden or off-screen copy.
    const count = await page.evaluate(() => (document.body.textContent ?? '').split('Quillon').length - 1);
    expect(count).toBe(1);
  });
}

for (const mode of MODES) {
  for (const theme of THEMES) {
    test(`axe: 0 violations, 0 incomplete on the review with the guest's details (${mode}, ${theme})`, async ({ page }, testInfo) => {
      await draw(page, testInfo, mode, theme);
      await expectAxeClean(page);
    });
  }
}

test('forget me: with no value in the vault the review is not drawn (the draw throws, nothing half-shown)', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'large-simple', theme: 'light', specs: [] });
  const message = await page.evaluate(() => {
    try {
      window.ssReview.draw({ name: '', email: '' });
      return 'drawn';
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
  });
  expect(message).toMatch(/no vault value for guest/);
  expect(await page.locator('ss-review').count()).toBe(0);
});
