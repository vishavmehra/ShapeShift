/**
 * public-pages: the evidence pages every site carries (conformance, accessibility, licences, privacy).
 * They are static pages made by tools/build-conformance.mjs. This spec checks three things in three engines:
 * the pages pass axe (WCAG 2.2 A/AA tags) in the conditions that matter most for a text page, they say what
 * the project knows and nothing more (no claim of compliance, the head pointer has no gesture accept, the
 * assistant's providers are named), and what they show is what the data files hold. Automated checks only.
 */
import { existsSync, readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { expectAxeClean, forcedColorsActive } from '../support/a11y';
import { sitePresent, SITE_URLS } from '../support/sites';

const SITES = (['hotel', 'taxi'] as const).filter(sitePresent);
const PAGES = ['conformance', 'accessibility', 'licenses', 'privacy'] as const;
const ALL = SITES.flatMap((site) => PAGES.map((name) => ({ site, name, path: `${name}.html` })));
// Hindi pages exist only when tools/build-conformance.mjs was run with --locales=en,hi (off until the engine shows Hindi).
const HI = SITES.flatMap((site) => PAGES.map((name) => ({ site, name, path: `${name}.hi.html` }))).filter(({ site, path }) => existsSync(new URL(`../../sites/${site}/${path}`, import.meta.url)));
const EVERY = [...ALL, ...HI];

const json = (path: string): unknown => JSON.parse(readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8'));
const visibleText = (page: Page): Promise<string> => page.evaluate(() => document.body.innerText);

const CONDITIONS = [
  { name: 'light', use: { colorScheme: 'light' } },
  { name: 'forced-colors', use: { forcedColors: 'active' } },
  { name: '320px', use: { viewport: { width: 320, height: 640 } } },
] as const;

for (const condition of CONDITIONS) {
  test.describe(`public-pages axe ${condition.name}`, () => {
    test.use(condition.use);
    for (const { site, path } of EVERY) {
      test(`${site}/${path}`, async ({ page }) => {
        test.slow(); // axe over a long table in WebKit took over 30 s while other suites ran: time only, never a finding
        await page.goto(`${SITE_URLS[site]}/${path}`, { waitUntil: 'networkidle' });
        if (condition.name === 'forced-colors') expect(await forcedColorsActive(page), 'forced-colors emulation is active').toBe(true);
        if (condition.name === '320px') {
          const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
          expect.soft(overflow, `horizontal scroll at 320 px on ${site}/${path}`).toBeLessThanOrEqual(0);
        }
        await expectAxeClean(page, `${site}/${path} [${condition.name}]`);
      });
    }
  });
}

/** Every link on the page stays on this site and answers 200; a link to a place on the same page has its target. */
async function expectLinksResolve(page: Page, site: (typeof SITES)[number]): Promise<void> {
  const hrefs = await page.$$eval('a[href], link[rel="alternate"][href]', (as) => as.map((a) => (a as HTMLAnchorElement).href));
  expect(hrefs.length).toBeGreaterThan(0);
  for (const href of new Set(hrefs)) {
    const url = new URL(href);
    if (url.hash && url.pathname === new URL(page.url()).pathname) {
      expect(await page.locator(`[id="${url.hash.slice(1)}"]`).count(), `${href} has a target`).toBeGreaterThan(0);
    } else {
      expect(url.origin, `${href} stays on this site`).toBe(SITE_URLS[site]);
      const res = await page.request.get(`${url.origin}${url.pathname}${url.search}`);
      expect(res.status(), href).toBe(200);
    }
  }
}

test.describe('public-pages structure', () => {
  for (const { site, path } of EVERY) {
    test(`${site}/${path}: one h1, a main landmark, a title that names the page, no script`, async ({ page }) => {
      const scripts: string[] = [];
      page.on('request', (r) => { if (r.resourceType() === 'script') scripts.push(r.url()); });
      await page.goto(`${SITE_URLS[site]}/${path}`, { waitUntil: 'networkidle' });
      await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
      await expect(page.getByRole('main')).toHaveCount(1);
      const h1 = await page.getByRole('heading', { level: 1 }).innerText();
      expect(await page.title()).toContain(h1);
      expect(scripts, 'a static evidence page loads no script').toEqual([]);
    });

    const hindi = path.endsWith('.hi.html');
    test(`${site}/${path}: no claim of compliance or certification, and every link on the page resolves`, async ({ page }) => {
      await page.goto(`${SITE_URLS[site]}/${path}`, { waitUntil: 'networkidle' });
      const text = await visibleText(page);
      // The Hindi words for compliance, conformity and certified are not used (the pages say measured, partly measured, does not claim).
      const claim = hindi ? /अनुपालन|अनुरूप|प्रमाणित/ : /\bcomplian(t|ce)\b|\bcertif(ied|ication)\b|\bfully accessible\b|\bsecure\b/i;
      expect(text).not.toMatch(claim);
      await expectLinksResolve(page, site);
    });
  }
});

test.describe('public-pages language', () => {
  for (const { site, path } of HI) {
    test(`${site}/${path} is in Hindi, names its English page, and is written in Devanagari`, async ({ page }) => {
      await page.goto(`${SITE_URLS[site]}/${path}`, { waitUntil: 'networkidle' });
      await expect(page.locator('html')).toHaveAttribute('lang', 'hi-IN');
      const english = path.replace('.hi.html', '.html');
      await expect(page.locator(`head link[rel="alternate"][hreflang="en"][href="${english}"]`)).toHaveCount(1);
      await expect(page.locator(`main a[hreflang="en"][href="${english}"]`)).toHaveCount(1);
      expect(await visibleText(page)).toMatch(/[\u0900-\u097F]{4}/);
    });
  }
});

test.describe('public-pages content', () => {
  for (const site of SITES) {
    test(`${site}/accessibility.html says what is and is not available: head pointer and voice are in progress and only the shaped screens of the hotel and the taxi offer them, read aloud is built, the head pointer has no gesture accept`, async ({ page }) => {
      await page.goto(`${SITE_URLS[site]}/accessibility.html`);
      const text = await visibleText(page);
      expect(text).toMatch(/head pointer is in progress[\s\S]*the steward does not offer it/i);
      expect(text).toMatch(/no gesture accept/i);
      expect(text).toMatch(/dwell can never reach the accept button of a confirmation dialog/i);
      expect(text).toMatch(/not been verified with a real camera/i);
      expect(text).toMatch(/nothing has been tried with a real camera/i);
      expect(text).toMatch(/nothing has been tried with a real microphone/i);
      expect(text).toMatch(/voice input is in progress[\s\S]*the steward does not offer it/i);
      expect(text).toMatch(/read aloud is built into the screens/i);
    });

    test(`${site}/privacy.html names the providers in order, the cookie, and what any website sees`, async ({ page }) => {
      await page.goto(`${SITE_URLS[site]}/privacy.html`);
      const text = await visibleText(page);
      expect(text).toMatch(/the provider of the key you added yourself[\s\S]*Nebius[\s\S]*Anthropic Claude/);
      expect(text).toMatch(/last fallback/i);
      expect(text.match(/Nebius/g)?.length).toBeGreaterThanOrEqual(2);
      expect(text).not.toMatch(/free tier|free service|improve its products/i);
      expect(text).toMatch(/as we read their published terms on 22 December 2026/i);
      expect(text).toMatch(/Nebius's terms in force that day let it store what it receives and use it to train small helper models[\s\S]*unless the account owner opts out/i);
      expect(text).toMatch(/terms that take effect on 27 December 2026 say it does not store what it receives by default/i);
      expect(text).toMatch(/deletes it within 30 days/i);
      expect(text).toMatch(/do not type anything about your health, money, family or where you live/i);
      expect(text).not.toMatch(/have not yet confirmed/i);
      expect(text).toMatch(/ss_sid/);
      expect(text).toMatch(/Google \(with a key from your own Google account\)/);
      expect(text).toMatch(/only if you add a key and choose a provider yourself; we never add or choose one for you/i);
      expect(text).toMatch(/these pages do not open your microphone or your camera on their own/i);
      expect(text).toMatch(/IP address/i);
      expect(text).toMatch(/browser type/i);
      expect(text).toMatch(/profile[\s\S]*never leaves this browser/i);
      for (const provider of ['Otari', 'OpenRouter', 'OpenAI', 'Groq']) expect(text, provider).toContain(provider);
    });

    test(`${site}/conformance.html shows the data file: the pin, the hash list, honest status`, async ({ page }) => {
      const data = json('sites/hotel/data/conformance.json') as { runtime: { commit: string; files: [string, string][] }; attestation: { records: number; publicKey: boolean }; screenReader: { transcripts: number } };
      await page.goto(`${SITE_URLS[site]}/conformance.html`);
      const text = await visibleText(page);
      expect(text).toContain(data.runtime.commit);
      await expect(page.locator('dl.hashes dt')).toHaveCount(data.runtime.files.length);
      await expect(page.locator('dl.hashes dd').first()).toHaveText(data.runtime.files[0]?.[1] ?? '');
      if (data.attestation.records === 0 || !data.attestation.publicKey) expect(text).toMatch(/Unsigned/);
      if (data.screenReader.transcripts === 0) expect(text).toMatch(/Not yet run/);
      expect(text).toMatch(/No testing session with disabled people/i);
      const served = await page.request.get(`${SITE_URLS[site]}/data/conformance.json`);
      expect(served.status()).toBe(200);
      expect((await served.json()).runtime.commit).toBe(data.runtime.commit);
    });

    test(`${site}/conformance.html lists each site's manifest, every action with its effect level, the regression agents (not people) and the judges' questions`, async ({ page }) => {
      await page.goto(`${SITE_URLS[site]}/conformance.html`);
      for (const h of ['Manifests and peers', 'Actions and their effect levels', 'Regression agents', 'Questions judges ask']) {
        await expect(page.getByRole('heading', { level: 2, name: h })).toBeVisible();
      }
      const actions = page.getByRole('table', { name: 'Actions of each site' });
      const rowOf = (action: string) => actions.getByRole('row').filter({ has: page.getByRole('rowheader', { name: action, exact: true }) });
      await expect(rowOf('book_room')).toContainText('Irreversible');
      await expect(rowOf('book_room')).not.toContainText('Read');
      await expect(rowOf('search_rooms')).toContainText('Read');
      await expect(rowOf('book_ride')).toContainText('Irreversible');
      const text = await visibleText(page);
      expect(text).toMatch(/These are not human outcomes/);
      expect(text.indexOf('These are not human outcomes')).toBeLessThan(text.indexOf('Imprecise pointer, by click noise'));
      expect(text).toMatch(/A listed origin does not mean that site is live/);
      expect(text).toMatch(/Is anything really booked\?/);
    });

    test(`${site}/conformance.html lists the CI jobs from the workflow, says what a result means, and loads no badge`, async ({ page }) => {
      const data = json('sites/hotel/data/conformance.json') as { ci: { jobs: { id: string }[]; run: { conclusion: string } | null } };
      await page.goto(`${SITE_URLS[site]}/conformance.html`);
      // The heading is read from the copy table, so a wording change there does not leave this test stale.
      const heading = (json('sites/hotel/copy/public.en.json') as Record<string, { text: string }>)['conf.ci.h']?.text ?? '';
      expect(heading.length).toBeGreaterThan(0);
      await expect(page.getByRole('heading', { name: heading })).toBeVisible();
      const rows = page.locator('table', { has: page.locator('caption', { hasText: 'CI workflow' }) }).locator('tbody tr');
      await expect(rows).toHaveCount(data.ci.jobs.length);
      const text = await visibleText(page);
      expect(text).toMatch(data.ci.run ? /The latest recorded run was on/ : /No CI run is recorded on this page yet/);
      expect(text).toMatch(/does not say that any page meets a standard/);
      // No status badge: a badge is an image from another origin, and these pages load nothing from other origins.
      const foreign = await page.locator('main img[src^="http"]').count();
      expect(foreign).toBe(0);
    });

    test(`${site}/conformance.html lists the 55 WCAG 2.2 A and AA criteria, each with one of three honest statuses`, async ({ page }) => {
      await page.goto(`${SITE_URLS[site]}/conformance.html`);
      const rows = page.locator('table', { has: page.locator('caption', { hasText: 'WCAG 2.2' }) }).locator('tbody tr');
      await expect(rows).toHaveCount(55);
      const statuses = (await rows.locator('td:nth-child(2)').allInnerTexts()).map((s) => s.trim());
      for (const status of statuses) expect(['Partly measured', 'Not measured', 'Does not apply']).toContain(status);
      // Nothing is ever marked as met: a criterion with a measured status says how, and the wording of the page never says "pass".
      expect(await rows.locator('td:nth-child(3)').allInnerTexts()).not.toContain('');
      expect((await page.locator('main').innerText()).toLowerCase()).not.toMatch(/\bcriteria? (is|are) met\b|\bmeets wcag\b|\bpasses wcag\b/);
    });

    test(`${site}/licenses.html lists every shipped package and serves the notices`, async ({ page }) => {
      const third = json('sites/hotel/data/third-party.json') as { packages: { name: string }[] };
      await page.goto(`${SITE_URLS[site]}/licenses.html`);
      const text = await visibleText(page);
      for (const { name } of third.packages) expect(text, name).toContain(name);
      const notices = await page.request.get(`${SITE_URLS[site]}/licenses/THIRD_PARTY.txt`);
      expect(notices.status()).toBe(200);
      expect(await notices.text()).toContain('axe-core');
    });
  }
});
