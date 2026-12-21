// Verify the Ed25519 signature on an AuditRecord (api-contracts §6, invariant I5). Signing is
// CLI-side (packages/cli, key only in CI secrets); the browser only ever verifies. The signed
// message is JCS({planHash, catalogHash, result, ts}); `checks` is not covered, which is why
// compile/invariants/audited.ts also rejects a record whose checks contradict its result.
import canonicalize from 'canonicalize';
import type { AuditRecord, AuditSignedMessage, Base64 } from '../types';

/** keyId to the raw 32-byte Ed25519 public key, standard base64. Shipped with the site. */
export type PublicKeys = Readonly<Record<string, Base64>>;

export type VerifyOutcome = 'valid' | 'invalid' | 'unknown-key' | 'unsupported';

const ED25519_PUBLIC_BYTES = 32;
const ED25519_SIGNATURE_BYTES = 64;

/** The exact bytes that are signed. */
export function signedBytes(m: AuditSignedMessage): Uint8Array<ArrayBuffer> {
  const text = canonicalize({ planHash: m.planHash, catalogHash: m.catalogHash, result: m.result, ts: m.ts });
  if (text === undefined) throw new Error('unreachable: plain object always canonicalizes');
  return new TextEncoder().encode(text);
}

function fromBase64(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

export async function verifyAuditRecord(
  record: AuditRecord,
  keys: PublicKeys,
  subtle: SubtleCrypto = crypto.subtle,
): Promise<VerifyOutcome> {
  const keyB64 = keys[record.keyId];
  if (keyB64 === undefined) return 'unknown-key';
  let raw: Uint8Array<ArrayBuffer>;
  let sig: Uint8Array<ArrayBuffer>;
  try {
    raw = fromBase64(keyB64);
    sig = fromBase64(record.sig);
  } catch {
    return 'invalid'; // atob throws on malformed base64
  }
  if (raw.length !== ED25519_PUBLIC_BYTES || sig.length !== ED25519_SIGNATURE_BYTES) return 'invalid';
  try {
    // VERIFY IN BROWSER: WebCrypto Ed25519 (importKey 'raw' + verify) in Chrome 137+, Firefox 129+
    // and Safari 17+; older engines throw NotSupportedError, which falls back to a live audit.
    const key = await subtle.importKey('raw', raw, { name: 'Ed25519' }, false, ['verify']);
    return (await subtle.verify({ name: 'Ed25519' }, key, sig, signedBytes(record))) ? 'valid' : 'invalid';
  } catch (e) {
    return e instanceof DOMException && e.name === 'NotSupportedError' ? 'unsupported' : 'invalid';
  }
}
