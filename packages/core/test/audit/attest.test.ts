/** Ed25519 verification of AuditRecords with real WebCrypto (Node 20+). */
import { describe, expect, it } from 'vitest';
import { signedBytes, verifyAuditRecord } from '../../src/audit/attest';
import type { AuditRecord, Base64, CatalogHash, PlanHash } from '../../src/types';
import { makeSigner, PASS } from './attest-helpers';

const P = 'a'.repeat(64);
const C = 'b'.repeat(64);

describe('verifyAuditRecord', () => {
  it('accepts a record signed with the matching key', async () => {
    const { keys, sign } = await makeSigner();
    expect(await verifyAuditRecord(await sign(P, C), keys)).toBe('valid');
  });

  it('signs JCS of exactly four fields, in sorted key order', () => {
    const text = new TextDecoder().decode(signedBytes({ planHash: P as PlanHash, catalogHash: C as CatalogHash, result: 'pass', ts: '2027-01-04T10:12:00Z' }));
    expect(text).toBe(`{"catalogHash":"${C}","planHash":"${P}","result":"pass","ts":"2027-01-04T10:12:00Z"}`);
  });

  it.each([
    ['planHash', { planHash: 'c'.repeat(64) as PlanHash }],
    ['catalogHash', { catalogHash: 'c'.repeat(64) as CatalogHash }],
    ['result', { result: 'fail' as const }],
    ['ts', { ts: '2027-01-05T10:12:00Z' as const }],
  ])('rejects a record whose %s was changed after signing', async (_f, change) => {
    const { keys, sign } = await makeSigner();
    const tampered: AuditRecord = { ...(await sign(P, C)), ...change };
    expect(await verifyAuditRecord(tampered, keys)).toBe('invalid');
  });

  // Every one of the 64 signature bytes, with a low-bit and a high-bit flip: 128 verifications,
  // enumerated (not sampled) so no position can go unchecked. They run together, so the cost is one
  // round of WebCrypto work (about 0.1 s here); the 20 s limit is headroom for a loaded CI runner.
  it('rejects a flipped signature byte at every position', async () => {
    const { keys, sign } = await makeSigner();
    const good = await sign(P, C);
    const raw = Uint8Array.from(atob(good.sig), (c) => c.charCodeAt(0));
    expect(raw.length).toBe(64);
    const verdicts = await Promise.all(
      Array.from(raw).flatMap((byte, i) =>
        [0x01, 0x80].map(async (mask) => {
          const copy = raw.slice();
          copy[i] = byte ^ mask;
          const sig = btoa(String.fromCharCode(...copy)) as Base64;
          return verifyAuditRecord({ ...good, sig }, keys);
        }),
      ),
    );
    expect(verdicts).toHaveLength(128);
    expect(verdicts.every((v) => v === 'invalid')).toBe(true);
    expect(await verifyAuditRecord(good, keys)).toBe('valid');
  }, 20_000);

  it('rejects a signature from another key, an unknown key id, and malformed input', async () => {
    const a = await makeSigner('ss-2026-12');
    const b = await makeSigner('ss-2026-12');
    expect(await verifyAuditRecord(await b.sign(P, C), a.keys)).toBe('invalid');
    expect(await verifyAuditRecord({ ...(await a.sign(P, C)), keyId: 'ss-2027-01' }, a.keys)).toBe('unknown-key');
    const good = await a.sign(P, C);
    for (const sig of ['', '!!!not base64', 'AAAA', btoa('x'.repeat(63)), btoa('x'.repeat(65))]) {
      expect(await verifyAuditRecord({ ...good, sig: sig as Base64 }, a.keys)).toBe('invalid');
    }
    expect(await verifyAuditRecord(good, { 'ss-2026-12': 'AAAA' as Base64 })).toBe('invalid');
  });

  it('supports key rotation: each record verifies under its own key id', async () => {
    const old = await makeSigner('ss-2026-12');
    const next = await makeSigner('ss-2027-01');
    const keys = { ...old.keys, ...next.keys };
    expect(await verifyAuditRecord(await old.sign(P, C), keys)).toBe('valid');
    expect(await verifyAuditRecord(await next.sign(P, C), keys)).toBe('valid');
  });

  it('does not cover `checks`; changing them leaves the signature valid (I5 rejects the contradiction)', async () => {
    const { keys, sign } = await makeSigner();
    const rec = { ...(await sign(P, C)), checks: { ...PASS, analytic: 'fail' as const } };
    expect(await verifyAuditRecord(rec, keys)).toBe('valid');
  });

  it('reports an engine without Ed25519 as unsupported, so the gate can run a live audit', async () => {
    const { keys, sign } = await makeSigner();
    const noEd = { importKey: async () => { throw new DOMException('no', 'NotSupportedError'); } } as unknown as SubtleCrypto;
    expect(await verifyAuditRecord(await sign(P, C), keys, noEd)).toBe('unsupported');
  });
});
