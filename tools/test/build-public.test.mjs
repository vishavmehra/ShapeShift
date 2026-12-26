// The public build constants (T-280; packages/core/src/config/build-env.ts, tools/lib/build-public.mjs): the defines a build adds, the key check that keeps a
// signing seed out of the bundle, and the engine module read back from a real esbuild bundle, with and without the defines.
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { describe, expect, it } from 'vitest';
import { BuildEnvError, buildEnv } from '../lib/build-env.mjs';
import { publicDefines, signingPublicKey } from '../lib/build-public.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const KEY = `${'A'.repeat(43)}=`; // the shape of a public key: 32 bytes of base64
const SEED = `${'B'.repeat(43)}=`;

/** The module as a bundle would carry it, with the given defines; its exports read back. */
async function load(define) {
  const out = await build({ entryPoints: [join(root, 'packages/core/src/config/build-env.ts')], bundle: true, format: 'esm', write: false, outfile: 'out.js', define, logLevel: 'silent' });
  const text = out.outputFiles[0].text;
  return import(`data:text/javascript;base64,${Buffer.from(text).toString('base64')}`);
}

describe('signingPublicKey', () => {
  it('is empty when unset, and the key (trimmed) when it has the shape of a public key', () => {
    expect(signingPublicKey({})).toBe('');
    expect(signingPublicKey({ SS_SIGNING_PUBKEY: '' })).toBe('');
    expect(signingPublicKey({ SS_SIGNING_PUBKEY: `${KEY}\n` })).toBe(KEY);
  });

  it.each(['short', `${'A'.repeat(44)}`, `${'A'.repeat(42)}==`, `${'A'.repeat(43)}!`])('refuses %j and names the variable, never the value', (value) => {
    let message = '';
    try {
      signingPublicKey({ SS_SIGNING_PUBKEY: value });
    } catch (error) {
      expect(error).toBeInstanceOf(BuildEnvError);
      message = error.message;
    }
    expect(message).toContain('SS_SIGNING_PUBKEY');
    expect(message).not.toContain(value);
  });

  it('refuses the signing seed given as the public key, and says nothing of its value', () => {
    expect(() => signingPublicKey({ SS_SIGNING_PUBKEY: SEED, SS_SIGNING_KEY: SEED })).toThrow(/not the signing key/);
    expect(signingPublicKey({ SS_SIGNING_PUBKEY: KEY, SS_SIGNING_KEY: SEED })).toBe(KEY);
  });
});

describe('config/build-env.ts in a bundle', () => {
  it('reads what the build baked in', async () => {
    const built = buildEnv({ SS_ENV: 'preview' });
    const m = await load({ ...built.define, ...publicDefines(built.name, { SS_SIGNING_PUBKEY: KEY }) });
    expect(m.SS_ENV).toBe('preview');
    expect(m.SS_ALLOW_FAULTS).toBe(true);
    expect(m.SS_SIGNING_PUBKEY).toBe(KEY);
    expect(m.SS_MODELS_ORIGIN).toBe('');
  });

  it('a production build has faults off, and a build with no key has an empty one', async () => {
    const built = buildEnv({ SS_ENV: 'production' });
    const m = await load({ ...built.define, ...publicDefines(built.name, {}) });
    expect([m.SS_ENV, m.SS_ALLOW_FAULTS, m.SS_SIGNING_PUBKEY]).toEqual(['production', false, '']);
  });

  it('with no define at all (a test, a tool) every default is the closed one', async () => {
    const m = await load({});
    expect([m.SS_ENV, m.SS_ALLOW_FAULTS, m.SS_SIGNING_PUBKEY, m.SS_MODELS_ORIGIN]).toEqual(['production', false, '', '']);
  });

  it('a name it does not know is production, never local', async () => {
    const m = await load({ __SS_ENV__: JSON.stringify('staging') });
    expect(m.SS_ENV).toBe('production');
  });
});
