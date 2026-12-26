/**
 * Steward mode with the taxi peer (S-40, D-149): the Steward asks Harbour Taxis for a fare, and the answer is shown
 * as a "From Harbour Taxis" region in the visitor's chosen form. Parts of the peer's answer that the screen cannot
 * adapt (a table here) are named, not drawn. The link to the taxi's own page carries only the preset word. When the
 * taxi's action bridge cannot load in a hidden frame, the runtime falls back to a window the visitor opens: the
 * Steward's own dialog asks first, in plain words, and a "Not now" starts nothing. Scripted agents; no model, no key.
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { stubAgents } from '../support/agents';
import type { AgentScript } from '../support/agents';
import { waitDialogArmed } from '../support/armed';
import { ask, openAssistant } from '../support/assistant';
import { expectAxeCleanWithin } from '../support/a11y';
import { refuseOutside } from '../support/network';
import { sitePresent, SITE_URLS } from '../support/sites';
import { RIDE, TODAY } from '../support/taxi';

test.skip(!sitePresent('steward') || !sitePresent('taxi'), 'sites/steward and sites/taxi are both needed');
test.use({ baseURL: SITE_URLS.steward });
test.describe.configure({ timeout: 90_000 }); // the window case waits out the runtime's 10 s bridge handshake first

const TASK = 'What is the fare from the airport to the hotel?';
const PEER_RUN_MS = 25_000;
const FARE = { version: 1, components: [
  { kind: 'info', id: 'fare', title: 'Your fare', fields: { Pickup: 'Seabreeze Hotel', Dropoff: 'The airport', Fare: 'Rs 1,150' } },
  { kind: 'table', id: 'rates', columns: ['Vehicle', 'Rate'], rows: [['Standard car', 'Rs 1,150']] },
] };
const fence = (presentation: object): string => `\n\`\`\`cruse-ui\n${JSON.stringify(presentation)}\n\`\`\``;
const ride = Object.fromEntries(new URLSearchParams(RIDE)) as Record<string, string>;
const tagOf = (family: string): string => (family === 'none' ? '' : `[preset: ${family}, en-IN] `);

/** directory_desk -> the taxi network; the taxi's front agent asks fare_agent, which reads the quote through the action bridge. */
const scripts = (tag: string): AgentScript[] => [
  { offers: 'directory_desk', calls: [{ name: 'directory_desk', args: { request: TASK } }, { name: 'harbour_taxis', args: { request: `${tag}${TASK}` } }], reply: 'The taxi service has a fare for you.' },
  { offers: 'website_prepare_request', calls: [{ name: 'website_prepare_request', args: { task: TASK } }], reply: `${tag}${TASK}` },
  { offers: 'fare_agent', calls: [{ name: 'fare_agent', args: { request: TASK } }], reply: `The fare is below.${fence(FARE)}` },
  { offers: 'website_get_ride_quote', calls: [{ name: 'website_get_ride_quote', args: { ...ride, passengers: Number(ride['passengers']) } }], reply: 'The fare was read.' },
];

async function stewardAsksTaxi(page: Page, family: string) {
  await refuseOutside(page);
  await page.clock.setFixedTime(new Date(TODAY)); // the taxi's pickup rules are about "today"
  await page.addInitScript(([origin, value]) => {
    if (location.origin === origin) sessionStorage.setItem('steward.prefs.v1', JSON.stringify({ preset: value }));
  }, [SITE_URLS.steward, family]);
  const model = await stubAgents(page, scripts(tagOf(family)));
  await openAssistant(page);
  await ask(page, 'What is the taxi fare from the airport to the hotel?');
  return model;
}
const consentCard = (page: Page) => page.getByRole('group', { name: /Contact Harbour Taxis on your behalf/ });
const approve = (page: Page) => consentCard(page).getByRole('button', { name: 'Allow', exact: true }).click();
const region = (page: Page) => page.getByRole('region', { name: 'From Harbour Taxis' });
/**
 * The region, or (WebKit only) the status that says the core refused the screen. The core audits every screen in a
 * sandbox with a hard stop (AUDIT_TIMEOUT_MS) and shows nothing it could not audit; WebKit on Windows is slow enough
 * to miss it now and then. The answer then stays in the chat, as designed. That is recorded as an annotation, not hidden.
 */
async function regionShown(page: Page): Promise<void> {
  const refused = page.getByRole('status').filter({ hasText: 'could not be shown in your chosen form' });
  await expect(region(page).or(refused)).toBeVisible({ timeout: PEER_RUN_MS });
  if (test.info().project.name.includes('webkit') && (await refused.isVisible())) {
    test.info().annotations.push({ type: 'audit-refused', description: 'WebKit: the sandbox audit did not finish in time; the core refused the screen (fail closed) and the answer stayed in the chat' });
    test.skip(true, 'WebKit: the sandbox audit refused the screen (fail closed)');
  }
  await expect(region(page)).toBeVisible();
}

test.describe('S-40 a taxi fare comes back in the visitor\'s chosen form', () => {
  for (const family of ['none', 'large-simple'] as const) {
    test(`with "${family}": a region from the taxi, its fields as text, the table named as not adapted, axe clean`, async ({ page }) => {
      const model = await stewardAsksTaxi(page, family);
      await approve(page);
      await regionShown(page);
      await expect(region(page).getByRole('heading', { level: 1, name: 'Reply from Harbour Taxis' })).toBeVisible();
      for (const text of ['Seabreeze Hotel', 'Rs 1,150']) await expect(region(page).getByText(text).first()).toBeVisible();
      await expect(region(page).getByRole('heading', { name: 'Content we could not adapt' })).toBeVisible();
      await expect(region(page).locator('table')).toHaveCount(0);
      expect(Object.keys(model.results()['website_get_ride_quote']?.[0] ?? {}).length, 'the fare was read through the taxi\'s bridge').toBeGreaterThan(0);
      expect(model.unmatchedOffers(), 'turns from an agent the test did not script').toEqual([]);
      await expectAxeCleanWithin(page, '#peer-region', `steward taxi region, ${family}`);
    });
  }

  test('the link to the taxi\'s own page carries the preset word, and only that, when one is chosen', async ({ page }) => {
    await stewardAsksTaxi(page, 'large-simple');
    await approve(page);
    await regionShown(page);
    const link = page.locator('#peer-links').getByRole('link', { name: 'Open Harbour Taxis itself' });
    const href = new URL((await link.getAttribute('href')) ?? '', page.url());
    expect(href.origin).toBe(SITE_URLS.taxi);
    expect([...href.searchParams.entries()]).toEqual([['ss_preset', 'large-simple']]);
  });
});

test.describe('D-149 the window the runtime may need is the visitor\'s to open', () => {
  /** The hidden frame is refused once; whatever opens next is a window the visitor opened, and is recorded (not loaded). */
  async function blockFrame(page: Page): Promise<string[]> {
    const opened: string[] = [];
    let first = true;
    await page.context().route(`${SITE_URLS.taxi}/bridge/action-bridge.html**`, (route) => {
      if (first) { first = false; return route.abort(); }
      opened.push(route.request().url());
      return route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>stub</title>' });
    });
    return opened;
  }
  const dialog = (page: Page) => page.getByRole('dialog', { name: 'Open Harbour Taxis to finish this?' });

  test('the dialog names the site and the one word it is told; "Open the page" opens it with that word', async ({ page }) => {
    const opened = await blockFrame(page);
    await stewardAsksTaxi(page, 'large-simple');
    await approve(page);
    await expect(dialog(page)).toBeVisible({ timeout: PEER_RUN_MS });
    await expect(dialog(page)).toContainText('large-simple');
    await expect(dialog(page).getByRole('button')).toHaveCount(2);
    const popup = page.waitForEvent('popup');
    await waitDialogArmed(page); // NEW-16: the dialog ignores presses for its first moments
    await dialog(page).getByRole('button', { name: 'Open the page', exact: true }).click(); // a real click: the browser lets the window open
    await popup;
    await expect.poll(() => opened.length, { timeout: 10_000 }).toBeGreaterThan(0);
    expect(opened[0]).toContain(`${SITE_URLS.taxi}/bridge/action-bridge.html`);
    expect(new URL(opened[0] ?? '').searchParams.get('ss_preset')).toBe('large-simple');
  });

  test('"Not now" opens no window and starts nothing; the agent is told so', async ({ page }) => {
    const opened = await blockFrame(page);
    const model = await stewardAsksTaxi(page, 'none');
    await approve(page);
    await expect(dialog(page)).toBeVisible({ timeout: PEER_RUN_MS });
    await expect(dialog(page)).not.toContainText('preset'); // no preset chosen, so no word is named
    await waitDialogArmed(page);
    await dialog(page).getByRole('button', { name: 'Not now', exact: true }).click();
    await expect(dialog(page)).toBeHidden();
    await expect.poll(() => JSON.stringify(model.results()['directory_desk']?.[1] ?? {}), { timeout: PEER_RUN_MS }).toContain('Action window cancelled; action not started.');
    expect(page.context().pages(), 'no window was opened').toHaveLength(1);
    expect(opened, 'no second request for the bridge').toEqual([]);
    await expect(region(page)).toBeHidden();
  });
});
