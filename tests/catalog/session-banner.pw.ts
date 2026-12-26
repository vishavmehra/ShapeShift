/**
 * The test-session banner (T-356, docs/user-testing.md §3.1): `?ss_session=Pn` puts "Test session — nothing is really
 * booked" first in the page; nothing else changes. It is off in a build that does not allow it (a production visitor must
 * never be told nothing is really booked), and it adds no live region, no storage and no request.
 */
import { expect, test } from '@playwright/test';
import { expectAxeClean, MODES, openFixture, THEMES } from '../../packages/core/test/catalog/harness';
import type { FixtureSpec } from '../../packages/core/test/catalog/fixture/entry';

const SPECS: readonly FixtureSpec[] = [{ tag: 'ss-heading', attrs: { level: '1', text: 'Your details' } }, { tag: 'p', text: 'A screen.' }];
const TEXT = 'Test session — nothing is really booked';

test('a test-session link in a build that allows it shows one banner, first in the page, named by its text', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  expect(await page.evaluate(() => window.ssBanner('?ss_session=P3', true))).toBe(true);
  expect(await page.evaluate(() => window.ssBanner('?ss_session=P3', true)), 'a second call finds it').toBe(true);
  await expect(page.getByRole('region', { name: TEXT })).toHaveCount(1);
  await expect(page.getByRole('region', { name: TEXT })).toHaveText(TEXT);
  expect(await page.evaluate(() => document.body.firstElementChild?.hasAttribute('data-ss-session-banner')), 'first in the page').toBe(true);
  expect(await page.locator('[data-ss-session-banner] [aria-live], [data-ss-session-banner][aria-live], [data-ss-session-banner] [role="status"], [data-ss-session-banner] [role="alert"]').count(), 'not a live region').toBe(0);
  expect(await page.evaluate(() => document.body.innerText.includes('P3')), 'the label is not shown').toBe(false);
});

test('no banner: production, no parameter, a bad label, a repeated parameter', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  for (const [search, allowed] of [['?ss_session=P3', false], ['', true], ['?ss_session=x', true], ['?ss_session=P1&ss_session=P2', true]] as const) {
    expect(await page.evaluate(([s, a]) => window.ssBanner(s, a), [search, allowed] as const), `${search} allowed=${String(allowed)}`).toBe(false);
  }
  await expect(page.locator('[data-ss-session-banner]')).toHaveCount(0);
});

for (const mode of MODES) {
  for (const theme of THEMES) {
    test(`axe with the banner: 0 violations, 0 incomplete (${mode}, ${theme})`, async ({ page }, testInfo) => {
      await openFixture(page, testInfo, { mode, theme, specs: SPECS });
      await page.evaluate(() => window.ssBanner('?ss_session=P3', true));
      await expectAxeClean(page);
    });
  }
}

test('forced colours: the banner is framed in system colours and still on screen', async ({ page }, testInfo) => {
  await page.emulateMedia({ forcedColors: 'active' });
  await openFixture(page, testInfo, { mode: 'lean', specs: SPECS });
  await page.evaluate(() => window.ssBanner('?ss_session=P3', true));
  await expect(page.getByRole('region', { name: TEXT })).toBeVisible();
  await expectAxeClean(page);
});
