// The signing key: an Ed25519 private seed from the environment, never from a file in the repo and
// never printed. SS_SIGNING_KEY is the standard base64 of the 32-byte seed (docs/env.template.md 4.2).
// Node crypto signs; the browser verifies with WebCrypto (core audit/attest.ts), which takes the
// raw 32-byte public key, so that is the form this module hands out.
import { createPrivateKey, createPublicKey, sign } from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import { CliError } from './errors';
import { sha256Hex } from './hash';
import { MSG } from './messages';

/** PKCS#8 wrapper of a raw Ed25519 seed: SEQUENCE { version 0, OID 1.3.101.112, OCTET STRING { OCTET STRING seed } }. */
const PKCS8_ED25519_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');
const SEED_B64 = /^[A-Za-z0-9+/]{43}=$/;
const KEY_ID = /^[a-z0-9][a-z0-9-]*$/;

export interface Signer {
  readonly keyId: string;
  /** Raw 32-byte public key, standard base64 (the shape of `PublicKeys` in audit/attest.ts). */
  readonly publicKey: string;
  /** Ed25519 signature of `message`, standard base64. */
  sign(message: Uint8Array): string;
}

// VERIFY IN NODE: Ed25519 via createPrivateKey (PKCS#8 DER) and sign(null, data, key) is proven on the Node 24 of
// this machine (tests/sign.test.ts); run the same tests on the Node 22 LTS CI image before relying on it.
export function signerFromSeed(seedBase64: string | undefined, keyId?: string): Signer {
  if (seedBase64 === undefined || seedBase64.trim() === '') throw new CliError(MSG.noKey);
  const text = seedBase64.trim();
  if (!SEED_B64.test(text)) throw new CliError(MSG.badKey);
  const seed = Buffer.from(text, 'base64');
  if (seed.length !== 32) throw new CliError(MSG.badKey);
  const privateKey: KeyObject = createPrivateKey({ key: Buffer.concat([PKCS8_ED25519_PREFIX, seed]), format: 'der', type: 'pkcs8' });
  // SPKI for Ed25519 is a 12-byte header and then the raw 32-byte key.
  const publicRaw = createPublicKey(privateKey).export({ type: 'spki', format: 'der' }).subarray(-32);
  const id = keyId ?? `ss-${sha256Hex(publicRaw).slice(0, 8)}`;
  if (!KEY_ID.test(id)) throw new CliError(MSG.badKeyId(id));
  return {
    keyId: id,
    publicKey: publicRaw.toString('base64'),
    sign: (message) => sign(null, message, privateKey).toString('base64'),
  };
}
