// `shapeshift keygen --out <path>`: a new Ed25519 signing pair, written to files and never printed.
// <path> gets the base64 of the 32-byte private seed (exactly what the secret SS_SIGNING_KEY holds)
// and <path>.pub the raw public key in base64. A file is never overwritten. The private seed is not
// returned to the caller, and the caller prints only the public key's path (R13).
// ponytail: no passphrase and no PEM: the seed goes straight into a password manager and the CI secret.
import { generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { KEY_FILE_MODE, PUBLIC_KEY_SUFFIX } from './config';
import { CliError } from './errors';
import { signerFromSeed } from './keys';
import { KEY_MSG } from './messages-owner';

export function writeKeyPair(path: string): { publicPath: string; keyId: string; publicKey: string } {
  const publicPath = `${path}${PUBLIC_KEY_SUFFIX}`;
  if (existsSync(path)) throw new CliError(KEY_MSG.exists(path));
  if (existsSync(publicPath)) throw new CliError(KEY_MSG.exists(publicPath));
  const { privateKey } = generateKeyPairSync('ed25519');
  // PKCS#8 for Ed25519 ends in the raw 32-byte seed (the same wrapper keys.ts builds).
  const seed = privateKey.export({ type: 'pkcs8', format: 'der' }).subarray(-32).toString('base64');
  const signer = signerFromSeed(seed);
  mkdirSync(dirname(path), { recursive: true });
  try {
    // VERIFY IN NODE: flag 'wx' fails when the file exists; `mode` is ignored on Windows (the folder's ACL applies).
    writeFileSync(path, `${seed}\n`, { flag: 'wx', mode: KEY_FILE_MODE });
    writeFileSync(publicPath, `${signer.publicKey}\n`, { flag: 'wx' });
  } catch (e) {
    throw new CliError((e as NodeJS.ErrnoException).code === 'EEXIST' ? KEY_MSG.exists(path) : KEY_MSG.failed(path));
  }
  return { publicPath, keyId: signer.keyId, publicKey: signer.publicKey };
}
