/**
 * The page language and title (WCAG 3.1.1, 2.4.2; dom/lang-title.ts) in a real document. axe's own rules are the
 * oracle: a page with no lang breaks html-has-lang, a page with no title breaks document-title, and setting them
 * mends both; "Show original" puts the page's own values back.
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { openFixture } from '../../packages/core/test/catalog/harness';

const SPECS = [{ tag: 'ss-heading', attrs: { level: '1', text: 'Check everything' } }] as const;
const failing = async (page: Page): Promise<string[]> => (await page.evaluate(() => window.ssFixture.runAxe())).violations.map((v) => v.split(':')[0] ?? '');

test('the engine sets html lang and the screen title; axe finds both, and "Show original" restores the page', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  // A host page with no language and no title: the two things the engine must supply.
  await page.evaluate(() => {
    document.documentElement.removeAttribute('lang');
    document.title = '';
  });
  expect(await failing(page)).toEqual(expect.arrayContaining(['html-has-lang', 'document-title']));

  const result = await page.evaluate(() => {
    const doc = document;
    const saved = window.ssMeta.captureMeta(doc);
    const heading = window.ssMeta.headingOf({ tag: 'div', attrs: {}, children: [{ tag: 'ss-heading', attrs: { level: '1', text: 'Check everything' } }] });
    window.ssMeta.setPageMeta(doc, { lang: window.ssMeta.langOf('en-IN'), title: window.ssMeta.titleOf(heading, 'Seabreeze Hotel', ' – ') });
    const during = { lang: doc.documentElement.lang, title: doc.title };
    return { saved, during };
  });
  expect(result.during).toEqual({ lang: 'en-IN', title: 'Check everything – Seabreeze Hotel' });
  expect(await failing(page)).toEqual([]);

  await page.evaluate((saved) => window.ssMeta.restoreMeta(document, saved), result.saved);
  expect(await page.evaluate(() => [document.documentElement.lang, document.title])).toEqual(['', '']);
});

test('a new step changes the title and a Hindi screen changes the language, then back', async ({ page }, testInfo) => {
  await openFixture(page, testInfo, { mode: 'lean', theme: 'light', specs: SPECS });
  const read = (): Promise<string[]> => page.evaluate(() => [document.documentElement.lang, document.title]);
  expect(await read()).toEqual(['en', 'SHAPESHIFT one-step fixture']);
  await page.evaluate(() => window.ssMeta.setPageMeta(document, { lang: 'hi-IN', title: window.ssMeta.titleOf('कितनी रातें?', 'Seabreeze', ' – ') }));
  expect(await read()).toEqual(['hi-IN', 'कितनी रातें? – Seabreeze']);
  await page.evaluate(() => window.ssMeta.setPageMeta(document, { lang: window.ssMeta.langOf('not a tag'), title: 'Step two' }));
  expect(await read()).toEqual(['hi-IN', 'Step two']); // a malformed locale leaves the language as it was
});
