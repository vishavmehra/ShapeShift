/**
 * Lead decision Q11 (T-664, T-260): a visitor can open Site mode on Harbour Taxis. What a visit sees, on the taxi's own origin:
 *   - every original page has the plain "Personalise this site" button in its header slot, made with no engine (PF-07), and
 *     the kill switch (`?shapeshift=off`) leaves the slot empty and loads no engine file at all;
 *   - the home page's chooser starts a shaped booking step on a tap, with no model call (R2);
 *   - `?ss_preset=` from Steward starts that mode on load, and any other value starts nothing.
 * The full ride, step by step, is a gate spec of its own; this one proves the door opens. Not run on the machine that wrote it.
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { BOOT_MS } from '../support/assistant';
import { watchModel } from '../support/gate';
import { launcher, STRIP } from '../support/personalise';
import { sitePresent, SITE_URLS } from '../support/sites';
import { TODAY } from '../support/taxi';

test.skip(!sitePresent('taxi'), 'sites/taxi is needed');
test.use({ baseURL: SITE_URLS.taxi });

const PAGES = ['index.html', 'quote.html?pickup=seabreeze&dropoff=airport&pickupDate=2027-01-05&pickupTime=10:30&passengers=2', 'booking.html', 'help.html'] as const;
const MODES = { lean: 'Standard', 'large-simple': 'Large and simple', 'one-step': 'One step at a time' } as const;
const ENGINE = /\/shapeshift\/(shapeshift\.(js|css)|audit-axe\.js|shapeshift-(voice|head)[^/]*\.js)$/;

/** The engine files the page asks for, by path. The plain button's three words are data (`shapeshift/en.json`), not engine. */
function watchEngine(page: Page): () => string[] {
  const paths: string[] = [];
  page.on('request', (request) => {
    const { pathname } = new URL(request.url());
    if (ENGINE.test(pathname)) paths.push(pathname);
  });
  return () => paths;
}

const slotWords = (page: Page): Promise<string[]> =>
  page.evaluate(() => Array.from(document.querySelectorAll('#ss-header-slot *')).map((el) => (el.textContent ?? '').trim()).filter((text) => text !== ''));

async function open(page: Page, path: string): Promise<void> {
  await page.clock.setFixedTime(new Date(TODAY));
  await page.goto(path, { waitUntil: 'networkidle' });
}

for (const path of PAGES) {
  test(`${path.split('?')[0]}: the header slot holds the one plain button, and no engine file is asked for before a press`, async ({ page }) => {
    const model = await watchModel(page);
    const engine = watchEngine(page);
    await open(page, path);
    await expect(launcher(page)).toBeVisible({ timeout: 20_000 });
    expect(await slotWords(page), 'the slot holds the one button and nothing else').toEqual([STRIP.open]);
    expect(engine(), 'PF-07: a visit that has chosen nothing loads no SHAPESHIFT code').toEqual([]);
    expect(model.calls(), 'requests to /llm/').toBe(0);
  });

  test(`${path.split('?')[0]}: the kill switch shows nothing and loads nothing`, async ({ page }) => {
    const engine = watchEngine(page);
    await open(page, `${path}${path.includes('?') ? '&' : '?'}shapeshift=off`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    expect(await slotWords(page)).toEqual([]);
    await expect(page.locator('#shaped')).toBeHidden();
    expect(engine()).toEqual([]);
  });
}

test('another page\'s button takes the visitor to the chooser on the home page', async ({ page }) => {
  await open(page, 'help.html');
  await launcher(page).click();
  await expect(page).toHaveURL(/\/index\.html#shaped$/);
  await expect(page.locator('#shaped')).toBeVisible();
});

test('the chooser: three modes; a tap starts a shaped booking step in the shaped surface, with no model call', async ({ page }) => {
  const model = await watchModel(page);
  await open(page, 'index.html');
  const chooser = page.locator('#shaped');
  await expect(chooser.getByRole('heading', { name: 'Book your ride in your own way' })).toBeVisible({ timeout: BOOT_MS });
  for (const name of Object.values(MODES)) await expect(chooser.getByRole('button', { name })).toBeVisible();
  await chooser.getByRole('button', { name: MODES['large-simple'] }).click();
  const surface = page.locator('#ss-root');
  await expect(surface.getByRole('heading', { level: 1 })).toBeVisible({ timeout: BOOT_MS });
  await expect(page.locator('#main')).toBeHidden();
  expect(model.calls(), 'a tap never calls a model (R2)').toBe(0);
});

test('Steward\'s link: ?ss_preset=<mode> starts that mode on load; two values, or one the page does not offer, start nothing', async ({ page }) => {
  await open(page, 'index.html?ss_preset=one-step');
  await expect(page.locator('#ss-root').getByRole('heading', { level: 1 })).toBeVisible({ timeout: BOOT_MS });
  for (const query of ['?ss_preset=huge', '?ss_preset=lean&ss_preset=one-step']) {
    const fresh = await page.context().newPage();
    await fresh.goto(`index.html${query}`, { waitUntil: 'networkidle' });
    await expect(fresh.locator('#shaped')).toBeVisible();
    await expect(fresh.locator('#ss-root')).toHaveCount(0);
    await fresh.close();
  }
});
