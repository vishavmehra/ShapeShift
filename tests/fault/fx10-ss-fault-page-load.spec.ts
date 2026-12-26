/**
 * FX-10 on the ORIGINAL page (T-544): `?ss_fault=proxy_429` is in force from page load, so the page's own chat (started long before any
 * shaped shell) is answered 429 inside the page and never reaches the network. Before this the flag took effect only when the shell started
 * (fx10-ss-fault-flag.spec.ts), so the FX-09 tests made their 429 at the network edge.
 *   [proxy_429, original chat]  a question typed into the chat gets a 429 in the page; no model request leaves it; the chat is not stuck
 *   [control]                   without the flag the same question reaches the network (the check is not blind)
 *   [no shaped code without it] a visit with no parameter loads no SHAPESHIFT bundle (PF-07), the flag does not change that for other visitors
 * Local or preview build only (the production build folds the flag away: tests/prod-smoke/fault-flag-ignored.spec.ts). Not run yet.
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { ask, chat, MODEL_PATH, openAssistant } from '../support/assistant';

/** Counts the model requests that reach the network and answers them as a working proxy would not matter: only the count is read. */
async function countModelRequests(page: Page): Promise<() => number> {
  let left = 0;
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.startsWith('/llm/')) left += 1;
  });
  await page.route(`**${MODEL_PATH}`, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' }));
  return () => left;
}

test('FX-10 [proxy_429] on the original page: the flag is in force at page load; the chat\'s question never reaches the network', async ({ page }) => {
  const left = await countModelRequests(page);
  await page.goto('index.html?ss_fault=proxy_429', { waitUntil: 'networkidle' });
  await expect(chat(page).input).toBeVisible({ timeout: 20_000 });
  await ask(page, 'Is breakfast included?');
  await page.waitForTimeout(2_000);
  expect(left(), 'model requests that left the page').toBe(0);
  // The page's own fetch gets the fault's answer.
  const status = await page.evaluate(async (path) => (await fetch(path, { method: 'POST', body: '{}' })).status, MODEL_PATH);
  expect(status).toBe(429);
  await expect(chat(page).input, 'the chat is usable again').toBeEnabled();
});

test('FX-10 control on the original page: without the flag the same question reaches the network', async ({ page }) => {
  const left = await countModelRequests(page);
  await openAssistant(page);
  await ask(page, 'Is breakfast included?');
  await expect.poll(left, { timeout: 15_000 }).toBeGreaterThan(0);
});

test('PF-07: a visit with no fault parameter loads no SHAPESHIFT engine bundle', async ({ page }) => {
  const loaded: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.endsWith('/shapeshift/shapeshift.js')) loaded.push(request.url());
  });
  await page.goto('index.html', { waitUntil: 'networkidle' });
  expect(loaded, 'the engine bundle is not fetched until the visitor chooses').toEqual([]);
});
