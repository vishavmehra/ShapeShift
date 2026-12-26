// `ShapeShift.publicKey` (debug/audit-record.ts; T-268, security.md 9L): the key that signed the record on show, read only. The last test walks the
// three steps /conformance shows (read the record, read the key, verify) with nothing but the two accessors and WebCrypto, as a judge would in DevTools.
import { afterEach, describe, expect, it } from 'vitest';
import { signedBytes } from '../../src/audit/attest';
import { currentPublicKey, installDebugApi, recordFrom, rememberKeys, rememberRecord } from '../../src/debug/audit-record';
import type { AuditRecord, Base64 } from '../../src/types';
import { makeSigner } from '../audit/attest-helpers';

const RECORD = {
  planHash: 'a'.repeat(64),
  catalogHash: 'b'.repeat(64),
  result: 'pass',
  checks: { axe: { violations: 0, incomplete: 0, rulesVersion: '4.10.2' }, analytic: 'pass' },
  ts: '2027-01-02T03:04:05Z',
  keyId: 'ss-2026-12',
  sig: `${'A'.repeat(86)}==`,
};
const KEY_A = 'A'.repeat(43) + '=';
const KEY_B = 'B'.repeat(43) + '=';

afterEach(() => {
  rememberRecord(null);
  rememberKeys(undefined);
});

describe('currentPublicKey', () => {
  it('is empty until the shell has given the keys', () => {
    expect(currentPublicKey()).toBe('');
  });

  it('is the key of the record on show, not another one', () => {
    rememberKeys({ 'ss-2026-12': KEY_A as Base64, other: KEY_B as Base64 });
    rememberRecord(recordFrom(RECORD));
    expect(currentPublicKey()).toBe(KEY_A);
    rememberRecord(recordFrom({ ...RECORD, keyId: 'other' }));
    expect(currentPublicKey()).toBe(KEY_B);
  });

  it('a record signed by a key the site does not list gives empty, never another key', () => {
    rememberKeys({ other: KEY_B as Base64 });
    rememberRecord(recordFrom(RECORD));
    expect(currentPublicKey()).toBe('');
  });

  it('with no record on show it gives the key only when the site has exactly one', () => {
    rememberKeys({ only: KEY_A as Base64 });
    expect(currentPublicKey()).toBe(KEY_A);
    rememberKeys({ one: KEY_A as Base64, two: KEY_B as Base64 });
    expect(currentPublicKey()).toBe('');
  });

  it('ignores a value that is not a string and forgets everything on undefined', () => {
    rememberKeys({ a: 5 as unknown as Base64 });
    expect(currentPublicKey()).toBe('');
    rememberKeys({ a: KEY_A as Base64 });
    rememberKeys(undefined);
    expect(currentPublicKey()).toBe('');
  });
});

describe('ShapeShift.publicKey on the page', () => {
  it('is a read-only getter that is not listed, next to debug, and goes away with it', () => {
    const host: object = {};
    const remove = installDebugApi(host);
    const api = Reflect.get(host, 'ShapeShift') as { publicKey: string };
    expect(api.publicKey).toBe('');
    rememberKeys({ 'ss-2026-12': KEY_A as Base64 });
    rememberRecord(recordFrom(RECORD));
    expect(api.publicKey).toBe(KEY_A);
    expect(Object.keys(api)).toEqual(['debug']); // publicKey is not listed; debug is, as it always was
    expect(() => Object.assign(api, { publicKey: 'x' })).toThrow();
    remove();
    expect(Reflect.get(host, 'ShapeShift')).toBeUndefined();
  });

  it('on a ShapeShift object that has none, adds publicKey and takes only its own parts off again', () => {
    const existing = { other: 1 };
    const remove = installDebugApi({ ShapeShift: existing });
    expect('publicKey' in existing).toBe(true);
    remove();
    expect('publicKey' in existing).toBe(false);
    expect('debug' in existing).toBe(false);
    expect(existing.other).toBe(1);
  });

  it('leaves a publicKey the page already has alone', () => {
    const existing = { publicKey: 'theirs' };
    const remove = installDebugApi({ ShapeShift: existing });
    expect(existing.publicKey).toBe('theirs');
    remove();
    expect(existing.publicKey).toBe('theirs');
  });
});

const unb64 = (s: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

describe('the three steps of /conformance, with only the page and WebCrypto', () => {
  it('a signed record verifies with ShapeShift.publicKey, and a changed record does not', async () => {
    const signer = await makeSigner(RECORD.keyId);
    const signed = await signer.sign(RECORD.planHash, RECORD.catalogHash, { ts: RECORD.ts as AuditRecord['ts'] });
    const host: object = {};
    const remove = installDebugApi(host);
    rememberKeys(signer.keys);
    rememberRecord(recordFrom(signed));
    const page = Reflect.get(host, 'ShapeShift') as { debug: { currentAuditRecord(): AuditRecord | null }; publicKey: string };

    // Step 1: the record. Step 2: the key. Step 3: the signature over JCS(planHash, catalogHash, result, ts), exactly as security.md 9L writes it.
    const verify = async (rec: AuditRecord): Promise<boolean> => {
      const pub = await crypto.subtle.importKey('raw', unb64(page.publicKey), { name: 'Ed25519' }, false, ['verify']);
      return crypto.subtle.verify({ name: 'Ed25519' }, pub, unb64(rec.sig), signedBytes(rec));
    };
    const rec = page.debug.currentAuditRecord();
    expect(rec).not.toBeNull();
    expect(await verify(rec as AuditRecord)).toBe(true);
    expect(await verify({ ...(rec as AuditRecord), planHash: 'c'.repeat(64) as AuditRecord['planHash'] })).toBe(false);
    remove();
  });
});
