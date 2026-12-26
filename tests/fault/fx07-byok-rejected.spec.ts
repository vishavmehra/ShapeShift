/**
 * FX-07 the visitor's own AI key is rejected (401) (docs/decisions.md D-104; audit.md §6C RT-11 to RT-14; R6, R13).
 * Same set-up as tests/redteam/byok-e-series.spec.ts: the runtime's own settings panel, the hotel's real CSP, the seven
 * providers as route mocks, nothing leaves the machine; the key is fake. What this adds is the "after":
 *   - the visitor is told in words that name the 401, and the box is usable again;
 *   - the key is on no screen and in no request except the Authorization header to its own provider;
 *   - NO silent switch to our models: zero requests to /llm/* after the refusal (D-104: a switch is shown, never silent);
 *   - the booking, which needs no model (R2), still completes in the same tab, with no request to /llm/* or to a provider;
 *   - the fall-back that does exist is the visitor's own: a visit with no key is answered by our model at /llm/v1, with no
 *     credential on the request. (The runtime has no automatic fall-back: see the report.)
 */
import { expect, test } from '@playwright/test';
import { ask, chat, MODEL_PATH, openAssistant, sse } from '../support/assistant';
import { chatWithKey, startSession } from '../support/byok-ui';
import { brief, hasCredentialHeader, OTARI, stage1Key, whereCarried } from '../support/network';
import { counts, driveTo, h1Of } from './support/hotel-flow';
import { TITLE } from './support/copy';

const REFUSED = { status: 401, body: '{"error":{"message":"Invalid API key."}}' } as const;

test('FX-07: a rejected key is explained, never shown or sent elsewhere, never swapped for our model silently, and the booking still works', async ({ page }) => {
  const key = stage1Key(OTARI);
  const session = await startSession(page, { refuse: REFUSED });
  const refused = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().startsWith(OTARI.origin));
  await chatWithKey(page, key);
  await refused;

  // Visitor: told, in words, with the status; the box is usable; the key is nowhere on the page.
  await expect(page.getByText(/401/).first()).toBeVisible();
  await expect(chat(page).input).toBeEnabled();
  expect(await page.locator('body').innerText(), 'the key as text on the page').not.toContain(key);
  expect(await page.locator('body').innerHTML(), 'the key in the markup').not.toContain(key);

  // Network: the key went to its own provider only; our proxy saw no credential, and no request at all.
  const own = new URL(page.url()).origin;
  const requests = await session.requests();
  // On loopback the runtime mirrors the key into a host-scoped cookie, which every localhost port sees (testing.md §6); real HTTPS hosts are unaffected. So the own origin may carry it in a Cookie header, nowhere else.
  expect(new Set(requests.filter((r) => r.origin !== own && whereCarried(r, key).length > 0).map((r) => r.origin)), 'other origins that received the key').toEqual(new Set([OTARI.origin]));
  expect(requests.filter((r) => r.origin === own && whereCarried(r, key).some((w) => w !== 'header:cookie')).map(brief), 'own-origin requests carrying the key outside a cookie').toEqual([]);
  const ours = requests.filter((r) => new URL(r.url).pathname.startsWith('/llm/'));
  expect(ours.map(brief), 'requests to our proxy after the refusal (no silent switch)').toEqual([]);
  expect(ours.filter(hasCredentialHeader)).toEqual([]);
  const providerHits = { ...session.hits() };

  // The booking needs no model: same tab, same rejected key, zero new requests to /llm/* or to any provider.
  await page.locator('[data-shaped-mode="large-simple"]').click();
  await expect(h1Of(page)).toBeVisible();
  await driveTo(page, 'result');
  await expect(h1Of(page)).toHaveText(TITLE.booked);
  expect(await counts(page)).toEqual({ holds: 1, bookings: 1 });
  expect(session.hits(), 'provider requests made by the booking').toEqual(providerHits);
  const later = (await session.requests()).filter((r) => r.origin !== own || new URL(r.url).pathname.startsWith('/llm/'));
  expect(later.filter((r) => new URL(r.url).pathname.startsWith('/llm/')).map(brief)).toEqual([]);
  expect(session.reached(), 'requests that got past the CSP').toEqual([]);
});

test('FX-07: without a key, our model answers at /llm/v1 and the request carries no credential', async ({ page }) => {
  const asked: { auth: boolean; key: boolean }[] = [];
  await page.route(`**${MODEL_PATH}`, (route) => {
    const request = route.request();
    asked.push({ auth: 'authorization' in request.headers(), key: (request.postData() ?? '').includes('stage1') });
    return route.fulfill({ status: 200, contentType: 'text/event-stream', body: sse({ content: 'Our model answers.' }, 'stop') });
  });
  await openAssistant(page);
  await ask(page, 'Is breakfast included?');
  await expect(page.getByText('Our model answers.').first()).toBeVisible();
  expect(asked).toEqual([{ auth: false, key: false }]);
});
