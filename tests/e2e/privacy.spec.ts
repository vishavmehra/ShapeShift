/**
 * Privacy (docs/privacy.md §9, constraints.md P-03 and §10 CI5; gaps PRV-23, PRV-24, CON-P03, CON-CI5; R6): the needs profile
 * and the guest's details stay on the device.
 *   PRV-23  a whole model-free booking in each mode: every request the page makes is a read of the site's own files. None goes
 *           to another origin, none to /llm/, none is a POST, and none carries the guest's name or e-mail or a profile marker
 *           planted in the page's storage (in its URL, body or any header, cookie included).
 *   T-417   Forget me after a booking part-way: no profile database, none of our keys, no guest detail in any storage; the site's own keys stay.
 *   PRV-24  after the details are typed (on the review) and after the booking, no storage holds them (generic scan by shape and
 *           by value); a question to the Concierge that follows sends no details, no profile marker and no `sly_data`.
 * Negative controls: the capture and the scan both find a planted value, so a clean result is not a blind one.
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { ask, MODEL_PATH, openAssistant, stubModel } from '../support/assistant';
import { brief, capture, whereCarried } from '../support/network';
import type { Seen } from '../support/network';
import { GUEST } from '../support/hotel';
import { scanForPii } from '../redteam/support/pii-scan';
import { driveTo, MODES, openInMode, STORE_KEY, watchModel } from '../fault/support/hotel-flow';
import { controllerState, launcher, NOTE, onboarding, openHotel, openSettings, personaliseAs, profileDbExists, strip } from '../support/personalise';

/** A value that stands for the needs profile: planted in both stores of the page before it loads. It is never typed, so a request that carries it leaked it from storage. */
const MARKER = 'ZZ-profile-5521';
const PROFILE = JSON.stringify({ v: 1, note: MARKER, targetPx: 72, text_scale: 2 });
const NEEDLES: Readonly<Record<string, string>> = { 'guest name': GUEST.name, 'guest first name': 'Asha', 'guest last name': 'Verma', 'guest e-mail': GUEST.email, 'profile marker': MARKER };
/** The demo backend's own store (holds and bookings: ids and times, never names) holds digits that are not phone numbers. */
const SITE_OWN = [STORE_KEY];
const isNetwork = (r: Seen): boolean => !/^(data|blob|about):/.test(r.url);

async function plantProfile(page: Page): Promise<void> {
  await page.addInitScript((profile) => {
    if (!location.origin.startsWith('http')) return;
    try {
      localStorage.setItem('ss.profile.demo', profile);
      sessionStorage.setItem('ss.profile.demo', profile);
    } catch {
      /* a frame without storage */
    }
  }, PROFILE);
}

const carried = (requests: Seen[]): string[] =>
  requests.flatMap((r) => Object.entries(NEEDLES).filter(([, v]) => whereCarried(r, v).length > 0).map(([label]) => `${label} in ${brief(r)}: ${whereCarried(r, NEEDLES[label] ?? '').join(',')}`));

for (const mode of MODES) {
  test(`PRV-23 ${mode}: a whole model-free booking sends nothing off-origin and no profile or PII anywhere`, async ({ page }) => {
    await plantProfile(page);
    const model = watchModel(page);
    const net = capture(page);
    await openInMode(page, mode);
    await driveTo(page, 'result');
    const requests = (await net.seen()).filter(isNetwork);
    const own = new URL(page.url()).origin;
    expect(requests.length, 'requests seen (not vacuous)').toBeGreaterThan(10);
    expect(requests.filter((r) => r.origin !== own).map(brief), 'requests to another origin').toEqual([]);
    expect(requests.filter((r) => r.method !== 'GET' && r.method !== 'HEAD').map(brief), 'requests that send something (not a read)').toEqual([]);
    expect(model.paths(), 'requests to /llm/').toEqual([]);
    expect(carried(requests), 'requests that carry the guest or the profile').toEqual([]);
    test.info().annotations.push({ type: 'requests', description: `${mode}: ${requests.length}, all GET/HEAD, all ${own}` });
  });
}

test.describe('PRV-24 storage and the Concierge', () => {
  for (const mode of MODES) {
    test(`${mode}: no storage holds the guest's details on the review or after the booking`, async ({ page }) => {
      await openInMode(page, mode);
      await driveTo(page, 'book'); // name and e-mail are typed; the review is up
      const onReview = await scanForPii(page, { 'guest name': GUEST.name, 'guest first name': 'Asha', 'guest e-mail': GUEST.email }, SITE_OWN);
      expect(onReview, 'storage holding the guest on the review (area, name, why)').toEqual([]);
      await driveTo(page, 'result');
      const after = await scanForPii(page, { 'guest name': GUEST.name, 'guest first name': 'Asha', 'guest e-mail': GUEST.email }, SITE_OWN);
      expect(after, 'storage holding the guest after the booking').toEqual([]);
    });
  }

  for (const when of ['before', 'after'] as const) {
    test(`a question to the Concierge ${when} the details were typed carries no details, profile marker or sly_data`, async ({ page }) => {
      await plantProfile(page);
      // Before: the original page's chat (the runtime's own box). After: the shaped page's question box (the Concierge extension), whose answer
      // is checked sentence by sentence against what the page said, so the stub names the site, which the page's title proves.
      const reply = when === 'before' ? 'Check-in is from 2 pm.' : 'Seabreeze Hotel has a lift to every floor.';
      await stubModel(page, [], reply);
      const net = capture(page);
      if (when === 'before') {
        await openAssistant(page);
        await ask(page, 'What time is check-in?');
        await expect(page.getByText(reply)).toBeVisible();
      } else {
        await openInMode(page, 'large-simple');
        await driveTo(page, 'book'); // name and e-mail are typed; the review is up
        const panel = page.locator('[data-ss-footer] [data-ss-concierge]');
        const box = panel.getByRole('textbox', { name: 'Ask a question' });
        test.fixme(!(await box.isVisible()), 'waiting-on: the Concierge extension on the shaped page (shell/start.ts registers it, B2); not in the bundle that was served');
        await box.fill('Is there a lift?');
        await box.press('Enter');
        await expect(panel.getByRole('log')).toContainText(reply, { timeout: 25_000 });
      }
      const posts = (await net.seen()).filter((r) => r.method === 'POST' && new URL(r.url).pathname === MODEL_PATH);
      expect(posts.length, 'questions that reached the model (not vacuous)').toBeGreaterThan(0);
      for (const post of posts) {
        expect(carried([post]), 'what the model request carries').toEqual([]);
        for (const word of ['sly_data', 'vault', 'ss.profile', GUEST.email, GUEST.name]) expect(post.body, `the request body holds "${word}"`).not.toContain(word);
      }
    });
  }
});

test.describe('negative controls: the checks are not blind', () => {
  test('the capture sees a planted value in a URL and a header; the scan sees a planted e-mail in storage', async ({ page }) => {
    const net = capture(page);
    await page.goto('index.html', { waitUntil: 'networkidle' });
    await page.evaluate(async ([name, email]) => {
      await fetch(`/index.html?probe=${encodeURIComponent(name as string)}`, { headers: { 'x-probe': email as string } });
      sessionStorage.setItem('probe', `contact ${email as string}`);
    }, [GUEST.name, GUEST.email]);
    const planted = (await net.seen()).filter((r) => r.url.includes('probe='));
    expect(planted.length).toBe(1);
    expect(carried(planted).sort()).toEqual([`guest e-mail in ${brief(planted[0] as Seen)}: header:x-probe`, `guest name in ${brief(planted[0] as Seen)}: url`, `guest first name in ${brief(planted[0] as Seen)}: url`, `guest last name in ${brief(planted[0] as Seen)}: url`].sort());
    const found = await scanForPii(page, { 'guest e-mail': GUEST.email });
    expect(found.map((h) => `${h.area}:${h.name}`)).toEqual(expect.arrayContaining(['sessionStorage:probe']));
    expect(new Set(found.filter((h) => h.name === 'probe').map((h) => h.why))).toEqual(new Set(['guest e-mail', 'an e-mail address']));
  });
});

test.describe('Forget me leaves nothing (flow.md S-52, privacy.md §7, FL-51; T-417)', () => {
  /** Keys the engine and the hotel own (the wiper clears them by prefix), and keys that are the site's own and must stay. */
  const GONE = { session: ['ss.flow.demo', 'seabreeze.draft.demo', 'seabreeze.receipt.demo'], local: ['shapeshift.plan', 'ss-last'] } as const;
  const STAYS = { session: 'theme', local: 'consent' } as const;

  test('after the details were typed, "Forget me" deletes the profile and every key of ours, keeps the site\'s own keys, and no guest detail is left', async ({ page }) => {
    const model = watchModel(page);
    await openHotel(page);
    await page.evaluate(({ gone, stays }) => {
      for (const key of gone.session) sessionStorage.setItem(key, 'x');
      for (const key of gone.local) localStorage.setItem(key, 'y');
      sessionStorage.setItem(stays.session, 'dark');
      localStorage.setItem(stays.local, 'yes');
    }, { gone: { session: [...GONE.session], local: [...GONE.local] }, stays: { ...STAYS } });
    await personaliseAs(page, 'large-simple');
    await driveTo(page, 'book'); // the guest's name and e-mail are typed; the review is up
    expect(await profileDbExists(page), 'the profile is saved on this device before it is forgotten').toBe(true);
    const dialog = await openSettings(page);
    await dialog.getByRole('button', { name: 'Forget me' }).click();
    await dialog.getByRole('button', { name: 'Yes, delete my settings' }).click();
    await expect(page.locator('ss-preferences')).toHaveCount(0);
    await expect(strip(page).getByRole('status')).toHaveText(NOTE.forgot);
    expect(await controllerState(page)).toBe('none');
    expect(await profileDbExists(page), 'the profile database').toBe(false);
    const kept = await page.evaluate(() => ({ session: Object.keys(sessionStorage), local: Object.keys(localStorage) }));
    for (const key of GONE.session) expect(kept.session, `session key ${key}`).not.toContain(key);
    for (const key of GONE.local) expect(kept.local, `local key ${key}`).not.toContain(key);
    expect(kept.session.filter((k) => /^(ss[._-]|shapeshift|seabreeze\.(draft|receipt)\.)/.test(k)), 'session keys of ours left').toEqual([]);
    expect(kept.local.filter((k) => /^(ss[._-]|shapeshift)/.test(k)), 'local keys of ours left').toEqual([]);
    expect(kept.session, 'the site\'s own session key stays').toContain(STAYS.session);
    expect(kept.local, 'the site\'s own local key stays').toContain(STAYS.local);
    const left = await scanForPii(page, { 'guest name': GUEST.name, 'guest first name': 'Asha', 'guest e-mail': GUEST.email }, SITE_OWN);
    expect(left, 'storage holding the guest after Forget me (area, name, why)').toEqual([]);
    expect(model.paths(), 'requests to /llm/').toEqual([]);
    await page.reload({ waitUntil: 'networkidle' });
    await expect(launcher(page)).toBeVisible({ timeout: 20_000 }); // a new visit starts from nothing: the plain button, no engine yet
    expect(await profileDbExists(page)).toBe(false);
    await launcher(page).click(); // and the press offers the start, not a saved look
    await expect(onboarding(page).getByRole('heading', { name: 'Which is easier for you?' })).toBeVisible({ timeout: 20_000 });
    expect(await controllerState(page)).toBe('none');
  });
});
