/**
 * T-268 (security.md §9L): the plan-signature check a judge or an owner makes in DevTools, on the real hotel in a real browser. The first shaped
 * screen is shown on a signed record (the hotel ships 110 since 2026-12-26, so it is not audited live), and the three steps of §9L work with
 * nothing but the page's own accessors and WebCrypto:
 *   1. ShapeShift.debug.currentAuditRecord() is the record of the screen on show: its plan hash is one the page computed for that screen
 *   2. ShapeShift.publicKey is the key the site ships for that record (attest/public-key.json)
 *   3. crypto.subtle.verify(Ed25519, key, sig, JCS({planHash, catalogHash, result, ts})) is true
 * and the converse: a screen that was audited live has no signed record, and the accessor says null (never a made-up one) with no key.
 * The /conformance page that shows these steps is T-324 (it claims no step); this spec is the run it says has not been done.
 */
import { expect, test } from '@playwright/test';
import { signedBytes } from '../../packages/core/src/audit/attest';
import type { AuditRecord } from '../../packages/core/src/types';
import { auditLive } from '../fault/support/live-audit';
import { learnDigests } from '../redteam/support/forge';
import { openInMode } from '../support/gate';

interface Shown {
  record: Record<string, unknown> | null;
  key: string;
  shipped: string | undefined;
  verified: boolean | null;
}

test.use({ viewport: { width: 1440, height: 900 } }); // a fixed size, so the first screen is the same in every run

test('the first shaped screen is shown on a signed record, and the three steps of security.md 9L verify it', async ({ page }) => {
  const digests = await learnDigests(page);
  await openInMode(page, 'lean');
  const shown = await page.evaluate(async (): Promise<Shown> => {
    const api = (window as unknown as { ShapeShift: { debug: { currentAuditRecord(): Record<string, unknown> | null }; publicKey: string } }).ShapeShift;
    const record = api.debug.currentAuditRecord();
    const key = api.publicKey;
    const bytes = (b64: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const { keys } = (await (await fetch('/attest/public-key.json')).json()) as { keys: Record<string, string> };
    let verified: boolean | null = null;
    if (record !== null) {
      const pub = await crypto.subtle.importKey('raw', bytes(key), { name: 'Ed25519' }, false, ['verify']);
      // JCS of four string fields: the keys in code-unit order, no spaces.
      const message = JSON.stringify({ catalogHash: record['catalogHash'], planHash: record['planHash'], result: record['result'], ts: record['ts'] });
      verified = await crypto.subtle.verify({ name: 'Ed25519' }, pub, bytes(String(record['sig'])), new TextEncoder().encode(message));
    }
    return { record, key, shipped: keys[String(record?.['keyId'])], verified };
  });

  expect(shown.record, 'a screen on a signed record has one').not.toBeNull();
  const record = shown.record as unknown as AuditRecord;
  expect(Object.keys(record).sort(), 'the record holds only what the check needs').toEqual(['catalogHash', 'checks', 'keyId', 'planHash', 'result', 'sig', 'ts']);
  expect(record.result).toBe('pass');
  expect(await digests(), 'the record is the one for a plan this page computed').toContain(record.planHash);
  expect(shown.key, 'ShapeShift.publicKey').not.toBe('');
  expect(shown.key, 'the key the site ships for that record').toBe(shown.shipped);
  expect(shown.verified, 'step 3: the signature holds').toBe(true);
  // The in-page message is the product's own canonical form, so the §9L snippet and attest.ts cannot drift apart.
  const text = new TextDecoder().decode(signedBytes(record));
  expect(text).toBe(JSON.stringify({ catalogHash: record.catalogHash, planHash: record.planHash, result: record.result, ts: record.ts }));
});

test('a screen audited live has no signed record: currentAuditRecord is null and publicKey is empty', async ({ page }) => {
  await auditLive(page); // the hotel ships records, so a screen with a valid one is not audited live: serve none
  await openInMode(page, 'lean');
  const shown = await page.evaluate(() => {
    const api = (window as unknown as { ShapeShift: { debug: { currentAuditRecord(): unknown }; publicKey: string } }).ShapeShift;
    return { record: api.debug.currentAuditRecord(), key: api.publicKey };
  });
  expect(shown).toEqual({ record: null, key: '' });
});

test('the conformance page shows the three steps, in words and as the code a reader pastes, and says what has not been run', async ({ page }) => {
  await page.goto('conformance.html');
  const section = page.getByRole('region', { name: 'Signed records' });
  await expect(section.getByRole('heading', { name: 'How a plan signature is checked' })).toBeVisible();
  await expect(section.getByRole('listitem')).toHaveCount(3);
  const code = await section.locator('pre code').innerText();
  for (const word of ['ShapeShift.debug.currentAuditRecord()', 'ShapeShift.publicKey', 'crypto.subtle.verify', 'Ed25519']) expect(code, word).toContain(word);
  await expect(section.getByText(/This page has not run them/)).toBeVisible(); // it claims no step it did not take
});
