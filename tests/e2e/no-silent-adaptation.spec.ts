/**
 * T-354 (design-doc §3 P2, §22.2): nothing changes the presentation without a choice. The visitor's browser settings (reduced motion,
 * forced colours, a dark scheme, a small touch screen) are signals a page could react to; SHAPESHIFT must not read them as "this
 * person needs a different page". With no mode chosen the hotel's original page is the same as without any setting, no shaped surface
 * is drawn, no engine script is fetched and no model is called. Choosing a mode is what changes it. Chromium only (emulation).
 * With the kill switch (`?shapeshift=off`) no engine file is fetched at all and no control strip is mounted (PF-07: the engine loads lazily,
 * on a visitor's choice; the spec follows the design, not whatever the page does today).
 */
import { expect, test } from '@playwright/test';
import type { Browser, BrowserContextOptions, Page } from '@playwright/test';
import { chooserButton, START_PATH, surface, watchModel } from '../support/gate';

test.skip(({ browserName }) => browserName !== 'chromium', 'emulation options are Chromium here; the rule is engine-independent');

const SETTINGS: readonly (readonly [string, BrowserContextOptions])[] = [
  ['reduced motion', { reducedMotion: 'reduce' }],
  ['forced colours', { forcedColors: 'active' }],
  ['dark scheme', { colorScheme: 'dark' }],
  ['a small touch screen', { viewport: { width: 320, height: 640 }, hasTouch: true, isMobile: true }],
];

/** What the page says and which engine parts are on it, never a value that was typed. */
async function readOriginal(page: Page): Promise<{ words: string; engineFiles: string[]; markers: string[]; shapedH1s: number }> {
  const engineFiles: string[] = [];
  page.on('request', (r) => { if (/\/shapeshift\/.*\.js(\?|$)/.test(r.url())) engineFiles.push(new URL(r.url()).pathname); });
  await page.goto(START_PATH, { waitUntil: 'networkidle' });
  return page.evaluate((files) => ({
    words: (document.querySelector('main')?.textContent ?? '').replace(/\s+/g, ' ').trim(),
    engineFiles: files,
    markers: [...document.documentElement.attributes, ...document.body.attributes].map((a) => a.name).filter((n) => n.startsWith('data-ss-')),
    shapedH1s: document.querySelectorAll('#ss-root h1, [data-ss-screen]').length,
  }), engineFiles);
}

async function original(browser: Browser, baseURL: string | undefined, options: BrowserContextOptions) {
  const context = await browser.newContext({ ...(baseURL === undefined ? {} : { baseURL }), ...options });
  try {
    const page = await context.newPage();
    const model = await watchModel(page);
    const seen = await readOriginal(page);
    return { ...seen, modelCalls: model.calls(), chooser: await chooserButton(page, 'lean').isVisible() };
  } finally {
    await context.close();
  }
}

test('browser settings alone change nothing: the original page, no engine, no model, until a mode is chosen', async ({ browser, baseURL }) => {
  const plain = await original(browser, baseURL, {});
  expect(plain.chooser, 'the page offers the choice').toBe(true);
  expect(plain.shapedH1s).toBe(0);
  expect(plain.engineFiles, 'no engine file before a choice').toEqual([]);
  for (const [name, options] of SETTINGS) {
    const seen = await original(browser, baseURL, options);
    expect(seen.words, `${name}: the same words`).toBe(plain.words);
    expect(seen.shapedH1s, `${name}: no shaped screen`).toBe(0);
    expect(seen.engineFiles, `${name}: no engine file`).toEqual([]);
    expect(seen.markers, `${name}: no SHAPESHIFT marker on the page`).toEqual(plain.markers);
    expect(seen.modelCalls, `${name}: no model call`).toBe(0);
  }
});

test('choosing a mode is what draws the shaped page (the control for the test above)', async ({ page }) => {
  await page.goto(START_PATH, { waitUntil: 'networkidle' });
  await chooserButton(page, 'lean').click();
  await expect(surface(page).getByRole('heading', { level: 1 })).toBeVisible({ timeout: 30_000 });
});

test('the kill switch loads nothing: no engine file, no control strip, the original page', async ({ page }) => {
  const model = await watchModel(page);
  const engineFiles: string[] = [];
  page.on('request', (r) => { if (/\/shapeshift\/.*\.(js|css)(\?|$)/.test(r.url())) engineFiles.push(new URL(r.url()).pathname); });
  await page.goto(`${START_PATH}?shapeshift=off`, { waitUntil: 'networkidle' });
  expect(engineFiles, 'no engine file with ?shapeshift=off').toEqual([]);
  await expect(page.getByRole('button', { name: 'Personalise this site' })).toHaveCount(0);
  await expect(page.locator('ss-personalise-button')).toHaveCount(0);
  await expect(surface(page), 'no shaped screen is drawn').toBeHidden();
  expect(model.calls(), 'requests to /llm/').toBe(0);
});
