/**
 * Red team, E-series for the visitor's key (scratchpad/reports/security-2026-12-21b.txt E1, E2, E4, E5, E9;
 * E3, E6, E7, E8, E10 are in byok-state.spec.ts). Same set-up as byok-key.spec.ts: the reference runtime's own
 * settings panel, the hotel's real CSP, the seven providers as route mocks, nothing leaves the machine.
 *   E1  a visit with no key, and a chat turn, makes no request to any provider.
 *   E2  Stage 1 key formats (conformance/key_vault.mjs): the model call goes to that provider only, even when
 *       the provider refuses the key (401); no /llm/v1 request carries Authorization.
 *   E4  (Chromium) no request to a provider is started by SHAPESHIFT's own scripts.
 *   E5  a Provider URL typed by hand to an origin the CSP does not name is blocked, and the key is sent nowhere.
 *   E9  a provider's 401 that echoes the key (in full, or masked) never puts the full key in the chat or the trace.
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { ask, BOOT_MS, chat, openAssistant, stubModel } from '../support/assistant';
import { chatWithKey, cspViolations, startSession, typeKey, typeProviderUrl } from '../support/byok-ui';
import { brief, fakeKey, hasCredentialHeader, OTARI, PROVIDER_ORIGINS, PROVIDERS, stage1Key, whereCarried } from '../support/network';
import { RUNTIME_OWNED, scanForSecret } from '../support/storage-scan';

const REFUSED = { status: 401, body: '{"error":{"message":"Invalid API key."}}' } as const;
const SITE_REPLY = 'Hello from the site model.';

test('E1: a visit with no key, and a chat turn, make no request to any provider', async ({ page }) => {
  const session = await startSession(page);
  await stubModel(page, [], SITE_REPLY); // the site-paid model, at our own /llm/v1
  await openAssistant(page);
  await ask(page, 'hello');
  await expect(page.getByText(SITE_REPLY)).toBeVisible();
  const own = new URL(page.url()).origin;
  const requests = await session.requests();
  expect(requests.filter((r) => r.origin !== own).map(brief), 'requests to any other origin').toEqual([]);
  expect(session.hits(), 'provider mocks that were asked anything').toEqual({});
  expect(session.reached(), 'requests that got past the CSP').toEqual([]);
});

for (const provider of PROVIDERS) {
  test(`E2: ${provider.name}, Stage 1 key format, refused with 401: the model call goes to ${provider.origin} only`, async ({ page }) => {
    const key = stage1Key(provider);
    const session = await startSession(page, { refuse: REFUSED });
    const chatCall = page.waitForRequest((r) => r.method() === 'POST' && r.url().startsWith(provider.origin));
    await chatWithKey(page, key);
    await chatCall;

    const own = new URL(page.url()).origin;
    const requests = await session.requests();
    const carriers = requests.filter((r) => r.origin !== own && whereCarried(r, key).length > 0);
    expect(new Set(carriers.map((r) => r.origin)), 'origins that received the key').toEqual(new Set([provider.origin]));
    expect(Object.keys(session.hits()), 'providers that were asked anything').toEqual([provider.origin]);
    const ours = requests.filter((r) => new URL(r.url).pathname.startsWith('/llm/'));
    expect(ours.filter(hasCredentialHeader).map(brief), 'our /llm/v1 requests with Authorization').toEqual([]);
    expect(ours.filter((r) => whereCarried(r, key).filter((w) => w !== 'header:cookie').length > 0).map(brief), 'our /llm/v1 requests carrying the key').toEqual([]);
    test.info().annotations.push({ type: 'requests-to-our-proxy-after-401', description: String(ours.length) });
    expect(session.reached()).toEqual([]);
  });
}

test('E4: no request to a provider is started by SHAPESHIFT code (Chromium CDP)', async ({ page, context, browserName }) => {
  test.skip(browserName !== 'chromium', 'CDP request initiators exist only in Chromium');
  interface Frame { url: string }
  interface Stack { callFrames: Frame[]; parent?: Stack }
  interface Initiator { type: string; url?: string; stack?: Stack }
  const started: { url: string; frames: string[] }[] = [];
  const flatten = (initiator: Initiator): string[] => {
    const urls = initiator.url ? [initiator.url] : [];
    for (let stack = initiator.stack; stack; stack = stack.parent) urls.push(...stack.callFrames.map((f) => f.url));
    return urls;
  };
  const session = await startSession(page);
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  // VERIFY IN BROWSER: CDP Network.requestWillBeSent carries initiator.stack.callFrames[].url (Chromium).
  cdp.on('Network.requestWillBeSent', (e: { request: { url: string }; initiator: Initiator }) => {
    if (PROVIDER_ORIGINS.some((o) => e.request.url.startsWith(o))) started.push({ url: e.request.url, frames: flatten(e.initiator) });
  });
  await chatWithKey(page, fakeKey(OTARI));
  await expect.poll(() => started.some((s) => s.url.includes('/chat/completions'))).toBe(true);
  await session.requests();

  const frames = started.flatMap((s) => s.frames);
  expect(frames.some((url) => url.includes('/runtime/')), 'the runtime started them (so this is not vacuous)').toBe(true);
  expect(frames.filter((url) => /\/shapeshift\/|shapeshift-glue|\/packages\/core\//.test(url)), 'SHAPESHIFT frames on those requests').toEqual([]);
});

test.describe('E5: a Provider URL typed by hand is held to the CSP', () => {
  const EVIL = ['https://evil.test/v1', 'https://api.groq.com.evil.test/openai/v1', 'http://api.openai.com/v1', 'https://openrouter.ai.evil.test/api/v1'];
  for (const url of EVIL) {
    test(`${url}: blocked by connect-src, and no request reaches the network`, async ({ page }) => {
      const key = fakeKey(OTARI);
      const session = await startSession(page);
      await openAssistant(page);
      await typeKey(page, key);
      await typeProviderUrl(page, url);
      const reloaded = page.waitForEvent('load', { timeout: 3_000 }).then(() => true, () => false);
      await page.getByRole('button', { name: 'Save and start' }).click();
      if (await reloaded) {
        await expect(chat(page).input).toBeVisible({ timeout: BOOT_MS });
        await ask(page, 'hello'); // the saved setup is used: this request goes to the typed address
      }
      const host = new URL(url).hostname;
      await expect.poll(async () => (await cspViolations(page)).some((v) => v.directive.startsWith('connect-src') && v.blocked.includes(host)),
        { message: `a connect-src violation naming ${host}` }).toBe(true);
      expect(session.reached().filter((u) => new URL(u).hostname === host), 'requests to it that got past the CSP').toEqual([]);
      expect(Object.keys(session.hits()).filter((o) => o.includes(host)), 'mocked providers named like it').toEqual([]);
    });
  }
});

test.describe('E9: a provider that echoes the key in its 401', () => {
  const echoes: [string, (key: string) => string][] = [
    ['in full', (key) => `{"error":{"message":"Incorrect API key provided: ${key}."}}`],
    ['masked', (key) => `{"error":{"message":"Incorrect API key provided: ${key.slice(0, 8)}****${key.slice(-4)}."}}`],
  ];
  for (const [how, body] of echoes) {
    test(`echo ${how}: the chat and the trace never hold the full key`, async ({ page }) => {
      const provider = OTARI;
      const key = stage1Key(provider);
      await startSession(page, { refuse: { status: 401, body } });
      const answered = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().startsWith(provider.origin));
      await chatWithKey(page, key);
      await answered;
      await expect(page.getByText(/401|Incorrect API key|invalid|key/i).first()).toBeVisible(); // the visitor is told
      await expectNoFullKey(page, key);
      test.info().annotations.push({ type: 'masked-echo-in-chat', description: String(await page.locator('body').innerText().then((t) => t.includes(key.slice(0, 8)))) });
    });
  }
});

/** The key is not in the page text, and only the runtime's own saved-setup storage holds it. */
async function expectNoFullKey(page: Page, key: string): Promise<void> {
  await expect(page.locator('body')).not.toContainText(key);
  const scan = await scanForSecret(page, key);
  expect(scan.hits.filter((h) => !(h.area !== 'trace' && h.area !== 'indexedDB' && RUNTIME_OWNED.test(h.name))), 'chat, trace or storage SHAPESHIFT writes').toEqual([]);
}
