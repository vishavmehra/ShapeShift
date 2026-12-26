/**
 * FX-10 the `?ss_fault=<id>` switch itself (docs/bugs.md §4B, docs/security.md AC-06; T-445, T-466, T-471, T-544): in a local or preview build the
 * switch works from the address alone, with no patch to any file; a name that is not one of the fifteen, or a parameter given twice, injects nothing.
 * (That a PRODUCTION build ignores it is tests/prod-smoke/fault-flag-ignored.spec.ts, which runs against the deployed site, and the unit tests of
 * packages/core/test/debug/install-fault.test.ts and tools/test/build-env.test.mjs.)
 *   [engine_throw]  the shell-layer fault: the original page is back, the shell says so, focus is on the original h1 (the F-01 result, from the real flag)
 *   [proxy_down]    the fetch-layer fault: a request to /llm/* is answered 503 in the page and never leaves it
 *   typo, doubled   nothing is injected: the request goes out and is answered by the network
 * The flag takes effect when the shaped shell starts (shaped-start.js calls installFaults); the original page's own chat is started earlier and is not
 * reached by it (reported to the lead: the FX-09 tests make their model faults at the network edge instead).
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { recordAnnouncements } from './support/announce';
import { COPY } from './support/copy';
import { counts, h1Of, screenOf } from './support/hotel-flow';

const MODEL = '/llm/v1/chat/completions';

async function startLean(page: Page, query: string): Promise<void> {
  await page.goto(`index.html${query}`, { waitUntil: 'networkidle' });
  await page.locator('[data-shaped-mode="lean"]').click();
}

/** A request to the model path made by the page itself: the status it got, and how many such requests reached the network. */
async function probe(page: Page): Promise<{ status: number; left: number }> {
  let left = 0;
  page.on('request', (request) => { if (new URL(request.url()).pathname.startsWith('/llm/')) left += 1; });
  await page.route('**/llm/**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' }));
  const status = await page.evaluate(async (path) => (await fetch(path, { method: 'POST', body: '{}' })).status, MODEL);
  return { status, left };
}

test('FX-10 [engine_throw]: the flag in the address puts the original page back, the shell says so, focus is on the original h1', async ({ page }) => {
  const said = await recordAnnouncements(page);
  await startLean(page, '?ss_fault=engine_throw');
  await expect.poll(said, { timeout: 20_000, message: 'the shell says it put the original page back' }).toContain(COPY.failOpen);
  await expect(page.getByRole('heading', { level: 1, name: 'Seabreeze Hotel' })).toBeVisible();
  await expect(screenOf(page), 'shaped screens on the page').toHaveCount(0);
  expect(await counts(page), 'nothing was held or booked').toEqual({ holds: 0, bookings: 0 });
  expect(await page.evaluate(() => document.activeElement?.tagName), 'the focused element after the fail-open').toBe('H1');
});

test('FX-10 [proxy_down]: the flag answers a model request with 503 inside the page, and it never reaches the network', async ({ page }) => {
  await startLean(page, '?ss_fault=proxy_down');
  await expect(h1Of(page)).toBeVisible({ timeout: 30_000 }); // the shell started, which is when the flag is read
  const { status, left } = await probe(page);
  expect(status, 'the answer the page got').toBe(503);
  expect(left, 'model requests that left the page').toBe(0);
});

test('FX-10 control: without the flag the same request goes out and gets the network\'s answer (the probe is not blind)', async ({ page }) => {
  await startLean(page, '');
  await expect(h1Of(page)).toBeVisible({ timeout: 30_000 });
  const { status, left } = await probe(page);
  expect(status).toBe(200);
  expect(left).toBe(1);
});

for (const query of ['?ss_fault=nope', '?ss_fault=proxy_down&ss_fault=proxy_429']) {
  test(`FX-10 ${query}: a name that is not a fault, or a doubled parameter, injects nothing`, async ({ page }) => {
    await startLean(page, query);
    await expect(h1Of(page)).toBeVisible({ timeout: 30_000 });
    const { status, left } = await probe(page);
    expect(status).toBe(200);
    expect(left).toBe(1);
  });
}
