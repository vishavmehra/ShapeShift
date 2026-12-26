/**
 * U-13 (technical-doc §14, T-254): WebCrypto Ed25519 in each judge engine. The engine's own `verifyAuditRecord` (audit/attest.ts, bundled here with
 * esbuild exactly as the shell uses it) runs inside Chromium, Firefox and WebKit on records signed in Node. An engine without Ed25519 would answer
 * 'unsupported' and the site would audit every screen live; this spec says which engines do. The cases pin one outcome each:
 *   valid       a correct signature
 *   invalid     one bit of the signature changed, a record signed "fail" and shown "pass", a record signed by another key
 *   unknown-key a key id the site does not list
 * and the real thing: every record the hotel ships (sites/hotel/attest/records.json) verifies with the key it ships (public-key.json).
 * The page is a blank page served by a route on the hotel origin (localhost: a secure context, so crypto.subtle exists; no CSP, so the bundle runs).
 */
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { makeSigner } from '../../packages/core/test/audit/attest-helpers';
import type { AuditRecord } from '../../packages/core/src/types';
import { SITE_URLS } from '../support/sites';

type Outcome = 'valid' | 'invalid' | 'unknown-key' | 'unsupported';
const PAGE_URL = `${SITE_URLS.hotel}/__ed25519__.html`;
const PLAN = 'a'.repeat(64);
const CATALOG = 'b'.repeat(64);

let bundle = '';
test.beforeAll(async () => {
  const built = await build({
    entryPoints: [fileURLToPath(new URL('../../packages/core/src/audit/attest.ts', import.meta.url))],
    bundle: true, format: 'iife', globalName: 'SSAttest', target: 'es2022', write: false, logLevel: 'warning',
  });
  bundle = built.outputFiles[0]?.text ?? '';
  expect(bundle.length, 'attest.ts bundled').toBeGreaterThan(0);
});

async function open(page: Page): Promise<void> {
  await page.route(PAGE_URL, (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>ed25519</title><p>blank</p>' }));
  await page.goto(PAGE_URL);
  await page.addScriptTag({ content: bundle });
}

const verifyInPage = (page: Page, record: AuditRecord, keys: Record<string, string>): Promise<Outcome> =>
  page.evaluate(([r, k]) => (window as unknown as { SSAttest: { verifyAuditRecord(r: unknown, k: unknown): Promise<Outcome> } }).SSAttest.verifyAuditRecord(r, k), [record, keys] as const);

const flipBit = (sig: string): string => btoa(String.fromCharCode(...Uint8Array.from(atob(sig), (c) => c.charCodeAt(0)).map((b, i) => (i === 0 ? b ^ 1 : b))));

test('the engine has WebCrypto Ed25519 and verifies a correctly signed record', async ({ page }) => {
  await open(page);
  const { keys, sign } = await makeSigner();
  expect(await verifyInPage(page, await sign(PLAN, CATALOG), keys)).toBe('valid');
});

test('one bit of the signature changed is invalid, not valid and not unsupported', async ({ page }) => {
  await open(page);
  const { keys, sign } = await makeSigner();
  const record = await sign(PLAN, CATALOG);
  expect(await verifyInPage(page, { ...record, sig: flipBit(record.sig) as AuditRecord['sig'] }, keys)).toBe('invalid');
});

test('a record signed "fail" and shown "pass" is invalid (the result is covered by the signature)', async ({ page }) => {
  await open(page);
  const { keys, sign } = await makeSigner();
  const failed = await sign(PLAN, CATALOG, { result: 'fail' });
  expect(await verifyInPage(page, { ...failed, result: 'pass' }, keys)).toBe('invalid');
});

test('a record signed by another key is invalid, and a key id the site does not list is unknown-key', async ({ page }) => {
  await open(page);
  const site = await makeSigner('ss-site');
  const other = await makeSigner('ss-site'); // the same id, a different key pair
  expect(await verifyInPage(page, await other.sign(PLAN, CATALOG), site.keys)).toBe('invalid');
  const stranger = await makeSigner('ss-nobody');
  expect(await verifyInPage(page, await stranger.sign(PLAN, CATALOG), site.keys)).toBe('unknown-key');
});

test('every record the hotel ships verifies with the key it ships', async ({ page }) => {
  await open(page);
  const result = await page.evaluate(async (origin) => {
    const att = (window as unknown as { SSAttest: { verifyAuditRecord(r: unknown, k: unknown): Promise<string> } }).SSAttest;
    const [{ records }, { keys }] = await Promise.all([fetch(`${origin}/attest/records.json`).then((r) => r.json()), fetch(`${origin}/attest/public-key.json`).then((r) => r.json())]);
    const outcomes: Record<string, number> = {};
    for (const record of records as unknown[]) {
      const o = await att.verifyAuditRecord(record, keys);
      outcomes[o] = (outcomes[o] ?? 0) + 1;
    }
    return { total: (records as unknown[]).length, outcomes };
  }, SITE_URLS.hotel);
  expect(result.total, 'records the hotel ships').toBeGreaterThan(0);
  expect(result.outcomes).toEqual({ valid: result.total });
});
