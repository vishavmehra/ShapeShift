// AES-GCM for the profile (privacy.md §10I.3). WebCrypto only, no third-party code.
// The key is generated non-extractable: script on the page can use it to decrypt but can never read its
// bytes out, and a storage dump holds a CryptoKey object, not key material. This stops casual inspection
// and other origins' dumps, not malware or DevTools on the same browser profile (stated in privacy.md §2.8).
import { PROFILE_MAX_BYTES } from '../config/thresholds';

/** GCM takes a 96-bit nonce (NIST SP 800-38D); a fresh random one per write. A fixed protocol size, not a tunable. */
const IV_BYTES = 12;
/** The GCM authentication tag WebCrypto appends to the ciphertext (128 bits, its default). */
const TAG_BYTES = 16;
/** Binds a ciphertext to this use, so a blob from another feature of the origin never decrypts as a profile. */
const AAD = new TextEncoder().encode('shapeshift.profile.v1');

export interface Sealed {
  readonly iv: Uint8Array<ArrayBuffer>;
  readonly ct: ArrayBuffer;
}

export const generateKey = (subtle: SubtleCrypto): Promise<CryptoKey> =>
  subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);

export async function seal(subtle: SubtleCrypto, key: CryptoKey, plain: Uint8Array<ArrayBuffer>): Promise<Sealed> {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const ct = await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: AAD }, key, plain);
  return { iv, ct };
}

/** Plain bytes, or `null` for anything that does not authenticate (a wrong key, a changed byte, a wrong size). */
export async function open(subtle: SubtleCrypto, key: CryptoKey, sealed: Sealed): Promise<Uint8Array | null> {
  // A profile is small by contract; a larger blob is not ours, so it is not decrypted at all.
  if (sealed.iv.length !== IV_BYTES || sealed.ct.byteLength > PROFILE_MAX_BYTES + TAG_BYTES) return null;
  try {
    return new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: sealed.iv, additionalData: AAD }, key, sealed.ct));
  } catch {
    return null;
  }
}
