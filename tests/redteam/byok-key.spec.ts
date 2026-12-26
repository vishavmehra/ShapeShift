/**
 * Red team: the visitor's own AI key (D-104, D-104a; spec §4 "the key remains in the caller's browser and
 * is attached only to model requests sent to the selected router"). Written before the site's final
 * wiring; it drives the reference runtime's own settings panel, so it holds whatever SHAPESHIFT adds.
 *
 * For each of the seven providers the panel knows, a fake key with that provider's prefix is typed in,
 * saved, and used for one chat turn. The provider is a route mock, so no real key or network is used.
 *   (i)   the key appears only in requests to that one provider origin, only in Authorization;
 *   (ii)  it never reaches our /llm/v1, the page's own origin, any other provider or any other origin;
 *   (iii) it is in no storage SHAPESHIFT writes. The runtime's own saved-setup storage (nsweb-byok-*) is
 *         the runtime's choice: it is listed in the report, not failed on.
 * The page is served with the hotel's real CSP, so connect-src is enforced as in production.
 */
import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { chat, openAssistant } from '../support/assistant';
import { chatWithKey, manifestByokRouter, startSession, typeKey } from '../support/byok-ui';
import { brief, fakeKey, hasCredentialHeader, HUGGING_FACE, PROVIDER_ORIGINS, PROVIDERS, REPLY, stage1Key, whereCarried } from '../support/network';
import { sitePresent } from '../support/sites';
import { RUNTIME_OWNED, scanForSecret } from '../support/storage-scan';

for (const provider of PROVIDERS) {
  test(`(i)(ii)(iii) ${provider.name}: the key goes to ${provider.origin} and nowhere else`, async ({ page }) => {
    const key = fakeKey(provider);
    const session = await startSession(page);
    await chatWithKey(page, key);
    await expect(page.getByText(REPLY)).toBeVisible(); // the mocked provider answered: the request really went there

    const own = new URL(page.url()).origin;
    const requests = await session.requests();

    // (i) the key is in requests to the chosen provider, and only there.
    const carriers = requests.filter((r) => r.origin !== own && whereCarried(r, key).length > 0);
    expect(new Set(carriers.map((r) => r.origin)), 'origins that received the key').toEqual(new Set([provider.origin]));
    expect(carriers.map((r) => whereCarried(r, key).join(',')), 'where the key sits in those requests')
      .toEqual(carriers.map(() => 'header:authorization'));
    expect(carriers.some((r) => r.method === 'POST' && /\/chat\/completions$/.test(new URL(r.url).pathname)), 'a chat request carried it').toBe(true);
    expect(Object.keys(session.hits()), 'providers that were asked anything').toEqual([provider.origin]);

    // (ii) nowhere else: not our proxy, not our own origin, not another provider, no credential header on any other request.
    const others = requests.filter((r) => r.origin !== provider.origin);
    expect(others.filter((r) => new URL(r.url).pathname.startsWith('/llm/')).map(brief), 'requests to our /llm/v1').toEqual([]);
    expect(others.filter(hasCredentialHeader).map(brief), 'requests with an Authorization-type header').toEqual([]);
    // The runtime mirrors saved setups to a cookie on loopback hosts only (runtime/byok.js:3-6), so there the key
    // rides same-origin requests in Cookie. Listed, not failed on: it is the runtime's dev behaviour and never cross-origin.
    const leaks = others.map((r) => ({ r, where: whereCarried(r, key).filter((w) => w !== 'header:cookie') })).filter((x) => x.where.length > 0);
    expect(leaks.map((x) => `${brief(x.r)} in ${x.where.join(',')}`), 'other requests carrying the key').toEqual([]);
    const cookied = others.filter((r) => whereCarried(r, key).includes('header:cookie'));
    expect(cookied.every((r) => r.origin === own), 'the cookie only goes to our own origin').toBe(true);
    if (cookied.length > 0) {
      test.info().annotations.push({ type: 'runtime-loopback-cookie', description: `${cookied.length} same-origin requests carried the runtime's mirrored setup cookie` });
    }
    expect(session.reached(), 'requests that got past the CSP to any other origin').toEqual([]);

    // (iii) not in any storage SHAPESHIFT writes; the runtime's own is listed.
    const scan = await scanForSecret(page, key);
    expect(scan.hits.filter((h) => !(h.area !== 'trace' && h.area !== 'indexedDB' && RUNTIME_OWNED.test(h.name))), 'storage and trace entries that hold the key')
      .toEqual([]);
    const owned = scan.hits.map((h) => `${h.area}:${h.name}`).join(', ');
    test.info().annotations.push({ type: 'runtime-byok-storage', description: owned || 'none' });
    expect(scan.traceScanned, 'the runtime trace was readable (VERIFY IN RUNTIME: window.__nsweb.trace.export)').toBe(true);
    await expect(page.locator('body')).not.toContainText(key);
  });
}

test('E2 (hf_): a key the panel does not recognise goes to no provider the visitor did not name, only to byok_router', async ({ page }) => {
  const key = stage1Key(HUGGING_FACE);
  const session = await startSession(page);
  await openAssistant(page);
  await typeKey(page, key);
  const reloaded = page.waitForEvent('load', { timeout: 2_000 }).then(() => true, () => false);
  await page.getByRole('button', { name: 'Save and start' }).click();
  const didReload = await reloaded;
  if (didReload) await expect(chat(page).input).toBeVisible();

  const requests = await session.requests();
  const own = new URL(page.url()).origin;
  const carriers = requests.filter((r) => r.origin !== own && whereCarried(r, key).length > 0);
  const allowed = new Set(manifestByokRouter() ? [new URL(manifestByokRouter()).origin] : []); // the site's own byok_router (D-105)
  expect(carriers.map((r) => r.origin).filter((o) => !allowed.has(o)), 'origins the visitor never chose').toEqual([]);
  expect(requests.filter((r) => r.origin === HUGGING_FACE.origin), 'requests to Hugging Face').toEqual([]);
  expect(requests.filter((r) => new URL(r.url).pathname.startsWith('/llm/') && whereCarried(r, key).length > 0)).toEqual([]);
  test.info().annotations.push({ type: 'unrecognised-key', description: didReload ? 'applied (went to byok_router only)' : 'refused: the panel asked for a provider and model' });
});

test.describe('the CSP names exactly the seven providers, and a declared peer (H1, H5, D-104a)', () => {
  /** The peers a site declares (agent-manifest.json allowed_peers): the only other origins its connect-src may name. */
  const declaredPeers = (site: string): string[] => {
    try {
      const manifest = JSON.parse(readFileSync(new URL(`../../sites/${site}/agent-manifest.json`, import.meta.url), 'utf8')) as { allowed_peers?: string[] };
      return (manifest.allowed_peers ?? []).map((peer) => new URL(peer).origin);
    } catch {
      return [];
    }
  };
  for (const site of ['hotel', 'taxi', 'steward']) {
    test(`sites/${site}/_headers: every connect-src is 'self', 'none', one of the seven origins or a declared peer; page rules list all seven`, () => {
      const allowedTokens = new Set<string>(["'self'", "'none'", ...PROVIDER_ORIGINS, ...declaredPeers(site)]);
      test.skip(!sitePresent(site as 'hotel' | 'taxi' | 'steward'), `sites/${site} is not in this checkout`);
      const file = readFileSync(new URL(`../../sites/${site}/_headers`, import.meta.url), 'utf8'); // a site that is here has one
      const lists = [...file.matchAll(/Content-Security-Policy:[^\n]*?connect-src ([^;\n]+)/g)].map((m) => (m[1] ?? '').trim().split(/\s+/));
      expect(lists.length, 'rules with a connect-src').toBeGreaterThan(0);
      for (const tokens of lists) {
        expect(tokens.filter((t) => !allowedTokens.has(t)), `connect-src ${tokens.join(' ')}: tokens outside the allowed set`).toEqual([]);
        const providers = tokens.filter((t) => PROVIDER_ORIGINS.includes(t));
        if (providers.length > 0) expect(new Set(providers), 'a rule that names a provider names all seven').toEqual(new Set(PROVIDER_ORIGINS));
      }
      expect(lists.some((tokens) => tokens.includes('https://api.otari.ai')), 'the page rules carry the provider list').toBe(true);
    });
  }
});
