/**
 * A fresh profile (docs/submission.md section 10 step 3): what a judge's first visit sees. Each test gets a new browser context, so no
 * cookie and no storage. Each home page must load, mount the assistant, set its session cookie, raise no page error or CSP violation,
 * and reach no origin outside the three sites and the peers they list. Reads only: no model call, no booking.
 */
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { chat } from '../support/assistant';
import { targets } from './support/targets';

test.describe.configure({ timeout: 60_000 });
const SESSION_COOKIE = 'ss_sid';
const CSP_NOISE = /Refused to|Trusted Type|violates the following Content Security Policy/i;
const peers = JSON.parse(readFileSync(new URL('../../sites/steward/data/peers.json', import.meta.url), 'utf8')) as { self: string; peers: { origin: string }[] };
const SITES = [
  { name: 'hotel', origin: targets.hotel },
  { name: 'taxi', origin: targets.taxi },
  { name: 'steward', origin: targets.steward },
] as const;
// The sites themselves, plus the origins the Steward lists when it is served from a copy that still names production.
const ALLOWED = new Set([...SITES.map((s) => s.origin), peers.self, ...peers.peers.map((p) => p.origin)]);

for (const site of SITES) {
  test(`${site.name}: a fresh visit loads, mounts the assistant, sets ${SESSION_COOKIE}, and stays on the listed origins`, async ({ page, context }) => {
    const problems: string[] = [];
    const outside = new Set<string>();
    page.on('pageerror', (error) => problems.push(`pageerror: ${error.message.slice(0, 120)}`));
    page.on('console', (m) => CSP_NOISE.test(m.text()) && problems.push(`console: ${m.text().slice(0, 120)}`));
    page.on('request', (r) => {
      const { protocol, origin } = new URL(r.url());
      if (/^https?:$/.test(protocol) && !ALLOWED.has(origin)) outside.add(origin);
    });
    expect((await context.cookies()).length, 'a fresh context has no cookie').toBe(0);

    const response = await page.goto(`${site.origin}/`, { waitUntil: 'networkidle' });
    expect(response?.status()).toBe(200);
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
    await expect(chat(page).input).toBeVisible({ timeout: 30_000 }); // the runtime has mounted: the Stage 1 page check needs it
    expect((await context.cookies(site.origin)).map((c) => c.name), 'the first page response sets the session cookie').toContain(SESSION_COOKIE);
    expect([...outside], 'origins reached outside the sites').toEqual([]);
    expect(problems).toEqual([]);
  });
}
