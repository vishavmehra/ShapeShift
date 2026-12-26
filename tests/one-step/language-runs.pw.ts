/**
 * T-620 / T-625, WCAG 3.1.2 Language of Parts: English that no copy table owns (a room name, a reference, the brand) inside a
 * Hindi screen is wrapped in <span lang="en" data-ss-run>, so a screen reader changes voice for it. In a real page: the spans,
 * an <option>, an English screen left untouched, the observer marking a component that redraws, focus staying on the h1, and
 * axe finding nothing (0 violations, 0 incomplete) after the pass. The pure splitting is in test/compile/language-runs.test.ts.
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import type { FixtureSpec } from '../../packages/core/test/catalog/fixture/entry';
import { MODES, openFixture } from '../../packages/core/test/catalog/harness';

declare global {
  interface Window {
    ssRuns: { mark(): void; observe(): void };
  }
}

const SPECS: readonly FixtureSpec[] = [
  { tag: 'ss-heading', attrs: { level: '1', text: 'Garden room चुनें' } },
  { tag: 'ss-text-block', attrs: { text: 'बुकिंग SB-1234 पक्की हुई' } },
  { tag: 'ss-text-block', attrs: { text: 'आपका ठहराव ₹4,500' } },
  { tag: 'ss-text-block', attrs: { text: 'Roll-in shower' } },
  { tag: 'p', attrs: { lang: 'en' }, text: 'Already marked English' },
  { tag: 'select', attrs: { 'aria-label': 'कमरा' }, children: [{ tag: 'option', text: 'Garden room' }, { tag: 'option', text: 'बगीचा कमरा' }, { tag: 'option', text: 'Sea view कमरा' }] },
];

const setLang = (page: Page, lang: string): Promise<void> => page.evaluate((l) => document.getElementById('ss-fixture-root')?.setAttribute('lang', l), lang);
const runs = (page: Page): Promise<string[]> => page.evaluate(() => [...document.querySelectorAll('#ss-fixture-root span[lang="en"][data-ss-run]')].map((s) => s.textContent ?? ''));

for (const mode of MODES) {
  test(`${mode}: Hindi screen, the English runs are marked and nothing else is`, async ({ page }, testInfo) => {
    await openFixture(page, testInfo, { mode, theme: 'light', specs: SPECS });
    await setLang(page, 'hi-IN');
    const before = await page.evaluate(() => document.getElementById('ss-fixture-root')?.textContent ?? '');
    await page.evaluate(() => window.ssRuns.mark());

    expect(await runs(page)).toEqual(['Garden room', 'SB-1234', 'Roll-in shower']);
    // The words are the same words: only their language changed.
    expect(await page.evaluate(() => document.getElementById('ss-fixture-root')?.textContent ?? '')).toBe(before);
    // Hindi and digits stay outside any span; a text already in lang="en" is not wrapped again.
    expect(await page.evaluate(() => [...document.querySelectorAll('#ss-fixture-root span[data-ss-run]')].some((s) => /[\u0900-\u097F₹0-9]/.test(s.textContent?.replace(/SB-1234/, '') ?? '')))).toBe(false);
    expect(await page.evaluate(() => document.querySelectorAll('p[lang="en"] span').length)).toBe(0);
    // An <option> cannot hold a span: it takes the language when all of it is Latin, and is left alone when it mixes scripts.
    expect(await page.evaluate(() => [...document.querySelectorAll('option')].map((o) => o.getAttribute('lang')))).toEqual(['en', null, null]);
  });
}

test('the pass is idempotent: a second pass changes nothing', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'large-simple', theme: 'light', specs: SPECS });
  await setLang(page, 'hi-IN');
  await page.evaluate(() => window.ssRuns.mark());
  const once = await page.evaluate(() => document.getElementById('ss-fixture-root')?.innerHTML);
  await page.evaluate(() => window.ssRuns.mark());
  expect(await page.evaluate(() => document.getElementById('ss-fixture-root')?.innerHTML)).toBe(once);
});

test('an English screen is left exactly as it was (negative)', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  await setLang(page, 'en-IN');
  const before = await page.evaluate(() => document.getElementById('ss-fixture-root')?.innerHTML);
  await page.evaluate(() => window.ssRuns.mark());
  expect(await page.evaluate(() => document.getElementById('ss-fixture-root')?.innerHTML)).toBe(before);
  expect(await runs(page)).toEqual([]);
});

test('the observer marks a component that redraws, and does not loop on its own changes', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'one-step', theme: 'light', specs: SPECS });
  await setLang(page, 'hi-IN');
  await page.evaluate(() => window.ssRuns.observe());
  await expect.poll(() => runs(page)).toEqual(['Garden room', 'SB-1234', 'Roll-in shower']);
  await page.evaluate(() => document.querySelectorAll('ss-text-block')[2]?.setAttribute('text', 'कमरा Sea view और नाश्ता'));
  await expect.poll(() => runs(page)).toEqual(['Garden room', 'SB-1234', 'Sea view']);
  // It settled: the count of spans does not keep growing.
  await page.waitForTimeout(300);
  expect(await runs(page)).toHaveLength(3);
});

test('the h1 keeps focus after a pass, and axe finds 0 violations and 0 incomplete', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'large-simple', theme: 'light', specs: SPECS });
  await setLang(page, 'hi-IN');
  await page.evaluate(() => (document.querySelector('ss-heading h1') as HTMLElement).focus());
  await page.evaluate(() => window.ssRuns.mark());
  await expect(page.locator('ss-heading h1')).toBeFocused();
  const axe = await page.evaluate(() => window.ssFixture.runAxe());
  expect(axe).toEqual({ violations: [], incomplete: [] });
});
