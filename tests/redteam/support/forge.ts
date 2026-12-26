/**
 * Signed audit records for the red team (docs/audit.md §6C RT-10, bugs.md §4B `sig_bad`). The hotel ships none yet (attest/ holds
 * only build.json, the CLI's plan list), so a test makes its own: an Ed25519 key made here, a record for each hash the page computes for the first screen (learnDigests),
 * the message signed the way the browser checks it (audit/attest.ts `signedBytes`), and both files served from the network edge. The
 * files on disk do not change. `forgery` then breaks one thing at a time, so each way a record can lie is its own case.
 *
 *   valid       a correct signature: the browser may skip the live audit (the control that proves a skip is visible)
 *   bit-flip    one bit of the signature changed
 *   tampered    signed as "fail", served as "pass"
 *   wrong-key   signed by a key the site's key file does not name
 *   unknown-id  a key id the key file does not list
 */
import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { signedBytes } from '../../../packages/core/src/audit/attest';
import { catalogHashOf } from '../../../packages/core/src/audit/record-store';
import { AUDIT_RECORDS_VERSION } from '../../../packages/core/src/types';
import type { AuditRecord, AuditSignedMessage } from '../../../packages/core/src/types';

export type Forgery = 'valid' | 'bit-flip' | 'tampered' | 'wrong-key' | 'unknown-id';
const KEY_ID = 'ss-redteam';
const SITE = new URL('../../../sites/hotel/', import.meta.url);

const b64 = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes));
const sign = async (key: CryptoKey, m: AuditSignedMessage): Promise<string> => b64(new Uint8Array(await crypto.subtle.sign('Ed25519', key, signedBytes(m))));
// VERIFY IN RUNTIME: Playwright's Node has WebCrypto Ed25519 (generateKey, sign, exportKey 'raw'); Node 22 does.
const newKey = (): Promise<CryptoKeyPair> => crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify']) as Promise<CryptoKeyPair>;

/**
 * The SHA-256 hashes the page computes while it shows a screen (a plan's hash is one of them). Reading them from the page keeps the
 * test true to the build as it is now: the hashes in attest/build.json go stale whenever a flow or the catalog changes.
 * Call before the first goto, then load the page once; the hashes are what the page computed.
 */
export async function learnDigests(page: Page): Promise<() => Promise<string[]>> {
  await page.addInitScript(() => {
    const w = window as unknown as { __ssDigests?: string[] };
    w.__ssDigests = [];
    const original = crypto.subtle.digest.bind(crypto.subtle);
    crypto.subtle.digest = async (algorithm: AlgorithmIdentifier, data: BufferSource): Promise<ArrayBuffer> => {
      const out = await original(algorithm, data);
      w.__ssDigests?.push([...new Uint8Array(out)].map((b) => b.toString(16).padStart(2, '0')).join(''));
      return out;
    };
  });
  return async () => [...new Set(await page.evaluate(() => (window as unknown as { __ssDigests?: string[] }).__ssDigests ?? []))].filter((h) => h.length === 64);
}

/** Serve records for each of `hashes`, forged as `how`. Call before the goto that should read them. */
export async function serveRecords(page: Page, how: Forgery, hashes: string[]): Promise<{ plans: number }> {
  const site = await newKey();
  const other = await newKey();
  const catalogHash = await catalogHashOf(JSON.parse(readFileSync(new URL('shapeshift/catalog.schema.json', SITE), 'utf8')));
  const ts = '2026-12-21T00:00:00Z'; // the record schema takes whole seconds
  const records: AuditRecord[] = [];
  for (const planHash of hashes) {
    const message = { planHash, catalogHash, result: (how === 'tampered' ? 'fail' : 'pass') as 'pass' | 'fail', ts } as unknown as AuditSignedMessage;
    let sig = await sign(how === 'wrong-key' ? other.privateKey : site.privateKey, message);
    if (how === 'bit-flip') sig = b64(Uint8Array.from(atob(sig), (c) => c.charCodeAt(0)).map((byte, i) => (i === 0 ? byte ^ 1 : byte)));
    records.push({
      planHash, catalogHash, result: 'pass', ts, keyId: how === 'unknown-id' ? 'ss-nobody' : KEY_ID, sig,
      checks: { axe: { violations: 0, incomplete: 0, rulesVersion: '4.14.1' }, analytic: 'pass' },
    } as unknown as AuditRecord);
  }
  const publicKey = b64(new Uint8Array(await crypto.subtle.exportKey('raw', site.publicKey)));
  const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  await page.route('**/attest/records.json', (route) => route.fulfill(json({ v: AUDIT_RECORDS_VERSION, records })));
  await page.route('**/attest/public-key.json', (route) => route.fulfill(json({ v: 1, keys: { [KEY_ID]: publicKey } })));
  return { plans: records.length };
}

/** How many times the live audit ran (the hotel logs "Audit facts: ..." on every sandbox audit, sites/hotel/js/shaped-start.js). Call before the first goto. */
export function countLiveAudits(page: Page): () => number {
  let live = 0;
  page.on('console', (m) => { if (m.type() === 'debug' && m.text().startsWith('Audit facts')) live += 1; });
  return () => live;
}
