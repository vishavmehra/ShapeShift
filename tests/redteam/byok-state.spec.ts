/**
 * Red team, E-series part 2 (scratchpad/reports/security-2026-12-21b.txt): where the visitor's key is kept and
 * how it arrives. Same set-up as byok-key.spec.ts.
 *   E7   Connect with Otari: a reply whose state does not match the sign-in this tab started is rejected;
 *        the address is cleaned; no key is in any URL. A matching reply is the control.
 *   E8   storage after Save and after Delete setup. The tab copy that Delete leaves behind is an upstream
 *        issue (runtime byok.js:51-61, ui.js:1472-1504): that one test is expected to fail.
 *   E3   (fixme) key active in each mode: provider bodies hold no vault or profile data, only the preset tag.
 *   E6   covered by tests/e2e/interop-peers.spec.ts 6.5 and 6.6 (steward calling peers with a key active: the peers see no key and cannot change the router).
 *   E10  (fixme) Stage 1 rehearsal with the Otari fake key: P6 and F1 PASS.
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { ask, openAssistant } from '../support/assistant';
import { openSettings, saveAndStart, startSession, typeKey } from '../support/byok-ui';
import { driveTo, MODES, openInMode } from '../support/gate';
import { GUEST } from '../support/hotel';
import { fakeKey, OTARI, REPLY, whereCarried } from '../support/network';
import { RUNTIME_OWNED, scanForSecret } from '../support/storage-scan';

const AUTHORIZE = `${OTARI.origin}/api/v1/oauth/apps/authorize*`;
const TOKEN = `${OTARI.origin}/api/v1/oauth/apps/token`;

/**
 * Otari's sign-in as a script: the authorize page sends the visitor straight back with a code and `state`
 * (the one the page sent, or a wrong one), and the token call answers with `granted`. Counts the token calls.
 */
async function otariSignIn(page: Page, granted: string, state: 'echo' | 'wrong'): Promise<{ tokenCalls: () => number }> {
  let tokenCalls = 0;
  await page.route(AUTHORIZE, (route) => {
    const asked = new URL(route.request().url());
    const back = new URL(asked.searchParams.get('redirect_uri') ?? '');
    back.searchParams.set('code', 'code-from-the-mock');
    back.searchParams.set('state', state === 'echo' ? (asked.searchParams.get('state') ?? '') : 'not-the-state-this-tab-sent');
    back.searchParams.set('iss', OTARI.origin);
    // A page that sends the visitor back: WebKit cannot fulfil a route with a 302, and this is what a sign-in page ends with.
    return route.fulfill({ status: 200, contentType: 'text/html', body: `<!doctype html><script>location.replace(${JSON.stringify(back.toString())})</script>` });
  });
  await page.route(TOKEN, (route) => {
    tokenCalls += 1;
    return route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: JSON.stringify({ access_token: granted }) });
  });
  return { tokenCalls: () => tokenCalls };
}

test.describe('E7: Connect with Otari', () => {
  for (const [state, accepted] of [['wrong', false], ['echo', true]] as const) {
    test(`${accepted ? 'control: a matching state is accepted' : 'a state that does not match is rejected'}; the address is cleaned; no key is in a URL`, async ({ page }) => {
      const granted = fakeKey(OTARI);
      const session = await startSession(page);
      const signIn = await otariSignIn(page, granted, state);
      await openAssistant(page);
      await openSettings(page);
      await page.getByRole('button', { name: 'Connect with Otari (US)' }).click();
      await expect(page.getByText(accepted ? /Connected to Otari/ : /The Otari sign-in failed: the reply did not match/).first()).toBeVisible({ timeout: 20_000 });

      expect(signIn.tokenCalls(), 'calls to the token endpoint').toBe(accepted ? 1 : 0);
      const search = new URL(page.url()).search;
      expect(search, 'the address after sign-in').toBe(''); // code, state and iss are removed (otari-connect.js restoreAddress)
      const requests = await session.requests();
      expect(requests.filter((r) => r.url.includes(granted)).map((r) => r.method), 'requests with the key in the URL').toEqual([]);
      expect(requests.filter((r) => whereCarried(r, granted).some((w) => w !== 'header:cookie' && w !== 'body')), 'the key outside a request body or cookie').toEqual([]);
      const scan = await scanForSecret(page, granted);
      const foreign = scan.hits.filter((h) => !(h.area !== 'trace' && h.area !== 'indexedDB' && RUNTIME_OWNED.test(h.name)));
      expect(foreign, 'storage SHAPESHIFT writes').toEqual([]);
      if (!accepted) expect(scan.hits, 'a rejected reply saves nothing').toEqual([]);
    });
  }
});

/** Open Advanced settings and press "Delete setup" (the selected saved setup). */
async function deleteSavedSetup(page: Page): Promise<void> {
  await openSettings(page);
  await page.getByText('Advanced settings (optional)').click();
  await page.getByRole('button', { name: 'Delete setup' }).click();
  await expect(page.getByText(/Deleted setup/).first()).toBeVisible();
}

test.describe('E8: storage after Save and after Delete setup', () => {
  // The runtime's own storage for a saved key (runtime/byok.js). The cookie is mirrored on loopback hosts only.
  const OWNED = ['localStorage:nsweb-byok-profiles-v1', 'sessionStorage:nsweb-byok-tab-key', 'sessionStorage:nsweb-byok-key', 'cookie:nsweb_byok_profiles_v1'];
  const saved = async (page: Page, key: string): Promise<string[]> =>
    (await scanForSecret(page, key)).hits.map((h) => `${h.area}:${h.name}`).sort();

  test('after Save the key is in the runtime saved setups and the tab copy, and nowhere else (the cookie on loopback only)', async ({ page }) => {
    const key = fakeKey(OTARI);
    await startSession(page);
    await openAssistant(page);
    await typeKey(page, key);
    await saveAndStart(page);
    const where = await saved(page, key);
    expect(where.filter((w) => !OWNED.includes(w)), 'places outside the runtime\'s own').toEqual([]);
    expect(where, 'both runtime stores hold it').toEqual(expect.arrayContaining(OWNED.slice(0, 2)));
    if (where.includes('cookie:nsweb_byok_profiles_v1')) {
      expect(['localhost', '127.0.0.1'], 'the runtime mirrors the cookie on loopback hosts only').toContain(new URL(page.url()).hostname);
    }
    test.info().annotations.push({ type: 'runtime-byok-storage', description: where.join(', ') });
  });

  test('after Delete setup the saved setups (and the loopback cookie) no longer hold the key', async ({ page }) => {
    const key = fakeKey(OTARI);
    await startSession(page);
    await openAssistant(page);
    await typeKey(page, key);
    await saveAndStart(page);
    await deleteSavedSetup(page);
    const where = await saved(page, key);
    expect(where.filter((w) => w.startsWith('localStorage:') || w.startsWith('cookie:'))).toEqual([]);
  });

  test('after Delete setup the tab copy is gone too', async ({ page }) => {
    test.fail(true, 'upstream: runtime byok.js:51-61 and ui.js:1472-1504 leave sessionStorage "nsweb-byok-tab-key" after Delete setup (scratchpad/upstream-byok.md item 1)');
    const key = fakeKey(OTARI);
    await startSession(page);
    await openAssistant(page);
    await typeKey(page, key);
    await saveAndStart(page);
    await deleteSavedSetup(page);
    const left = await saved(page, key);
    test.info().annotations.push({ type: 'left-after-delete', description: left.join(', ') || 'nothing' });
    expect(left).toEqual([]);
  });
});

const WAITING_E3 = 'two things are missing: the hotel Concierge\'s prompt carries no "[preset: ...]" tag (only the Steward adds it), and while a shaped booking runs the original page\'s chat is hidden and the shaped page has no question box yet (B2), so no question can be asked after the details are typed';
const PRESET_TAG = /^\[preset: (lean|large-simple|one-step), ll-[A-Z]{2}\]$/;
for (const mode of MODES) {
  test.fixme(`E3 ${mode}: with a key active, the provider's request has no vault or profile data, and the preset tag is the only SHAPESHIFT text`,
    { annotation: { type: 'waiting-on', description: WAITING_E3 } }, async ({ page }) => {
      const session = await startSession(page);
      await openAssistant(page);
      await typeKey(page, fakeKey(OTARI));
      await saveAndStart(page);
      await openInMode(page, mode);
      await driveTo(page, 'book'); // the vault now holds GUEST's name and email
      await ask(page, 'What time is check-in?');
      await expect(page.getByText(REPLY)).toBeVisible();
      const posts = (await session.requests()).filter((r) => r.origin === OTARI.origin && r.method === 'POST');
      expect(posts.length, 'requests to the provider').toBeGreaterThan(0);
      for (const post of posts) {
        for (const sentinel of [GUEST.name, GUEST.email, 'sly_data', 'vault']) expect(post.body, `body holds "${sentinel}"`).not.toContain(sentinel);
        for (const tag of post.body.match(/\[preset:[^\]]*\]/g) ?? []) expect(tag).toMatch(PRESET_TAG);
      }
      expect(posts.some((p) => p.body.includes(`[preset: ${mode},`)), 'the preset tag of this mode is sent').toBe(true);
    });
}

// E6 (steward calling peers with a key active: peer requests are GETs with no credential or key, the peer's own llm_router is ignored, the
// In use line is unchanged) is tests/e2e/interop-peers.spec.ts "6.5 with a visitor key active ..." and 6.6 (private value and preset label). It
// runs the real steward with scripted agents and a fake key in three engines; a second copy here would only repeat it.

test.describe('E10: Stage 1 rehearsal with the Otari fake key', () => {
  test.fixme('files.secrets (F1) and page.key (P6) PASS, the real model request is INFO; the check typed a key',
    { annotation: { type: 'waiting-on', description: 'the hotel is publisher_funded, so the check types no key ("The check typed no key"). Needs a rehearsal run on a BYOK-only manifest (ci / sites-builder)' } },
    async ({ browserName }) => {
      test.skip(browserName !== 'chromium', 'one rehearsal run is enough; it starts its own Chrome');
      test.setTimeout(300_000);
      // VERIFY IN RUNTIME: tools/stage1-rehearsal.mjs prints `PASS    P6 page.key` and `PASS    F1 files.secrets` (seen 2026-12-21).
      const run = spawnSync('node', ['tools/stage1-rehearsal.mjs'], { encoding: 'utf8', cwd: new URL('../../', import.meta.url), env: { ...process.env, STAGE1_SITES: 'hotel' }, timeout: 290_000 });
      const out = `${run.stdout}\n${run.stderr}`;
      expect(out).toMatch(/^PASS\s+F1 files\.secrets/m);
      expect(out).toMatch(/^PASS\s+P6 page\.key/m);
      expect(out).toMatch(/^INFO\s+P2 page\.model/m);
      expect(out).not.toMatch(/^FAIL/m);
      expect(out, 'a key was typed').not.toMatch(/The check typed no key/);
      expect(run.status).toBe(0);
    });
});
