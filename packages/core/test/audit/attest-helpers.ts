// Test-only signing with WebCrypto Ed25519 (the real signer lives in packages/cli, later).
import { signedBytes } from '../../src/audit/attest';
import type { PublicKeys } from '../../src/audit/attest';
import type { AuditChecks, AuditRecord, AuditResult, Base64, CatalogHash, PlanHash } from '../../src/types';

const b64 = (bytes: ArrayBuffer): Base64 => btoa(String.fromCharCode(...new Uint8Array(bytes))) as Base64;

export const PASS: AuditChecks = { axe: { violations: 0, incomplete: 0, rulesVersion: '4.14.1' }, analytic: 'pass' };

export async function makeSigner(keyId = 'ss-2026-12') {
  const pair = (await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify'])) as CryptoKeyPair;
  const keys: PublicKeys = { [keyId]: b64(await crypto.subtle.exportKey('raw', pair.publicKey)) };
  const sign = async (
    planHash: string,
    catalogHash: string,
    over: { result?: AuditResult; checks?: AuditChecks; ts?: AuditRecord['ts'] } = {},
  ): Promise<AuditRecord> => {
    const unsigned = {
      planHash: planHash as PlanHash,
      catalogHash: catalogHash as CatalogHash,
      result: over.result ?? 'pass',
      ts: over.ts ?? ('2027-01-04T10:12:00Z' as const),
    };
    const sig = b64(await crypto.subtle.sign('Ed25519', pair.privateKey, signedBytes(unsigned)));
    return { ...unsigned, checks: over.checks ?? PASS, keyId, sig };
  };
  return { keys, sign };
}
