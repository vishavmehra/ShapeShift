// The public constants a build adds to esbuild's `define` besides the flags of build-env.mjs (T-280, env.template.md 6.2): the environment name and the
// signing PUBLIC key, read by packages/core/src/config/build-env.ts. The key comes from the build's environment (`SS_SIGNING_PUBKEY`, for example
// `SS_SIGNING_PUBKEY="$(cat hotel-signing.key.pub)"`); it is never read from a file here, never committed, and never printed: an error names the variable only.
import { BuildEnvError } from './build-env.mjs';

/** Standard base64 of exactly 32 bytes (an Ed25519 public key, `attest/public-key.json`). */
const KEY_SHAPE = /^[A-Za-z0-9+/]{43}=$/;

/**
 * @param {Record<string, string | undefined>} [env]
 * @returns {string} the key, or '' when SS_SIGNING_PUBKEY is not set
 */
export function signingPublicKey(env = process.env) {
  const value = env.SS_SIGNING_PUBKEY?.trim();
  if (value === undefined || value === '') return '';
  if (!KEY_SHAPE.test(value)) throw new BuildEnvError('SS_SIGNING_PUBKEY must be the base64 of a 32-byte Ed25519 public key');
  // A signing seed has the same shape as a public key. Never let the private one into a file everyone downloads.
  if (value === env.SS_SIGNING_KEY?.trim()) throw new BuildEnvError('SS_SIGNING_PUBKEY must be the public key, not the signing key');
  return value;
}

/** The two defines, as source text for esbuild. @param {'local' | 'preview' | 'production'} name */
export const publicDefines = (name, env = process.env) => ({ __SS_ENV__: JSON.stringify(name), __SS_SIGNING_PUBKEY__: JSON.stringify(signingPublicKey(env)) });
