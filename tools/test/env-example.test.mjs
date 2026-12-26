// .env.example (gaps T-585, T-589): names only, fake placeholders, every name read by code that exists, and the file is
// not ignored (the hygiene guard H1 allows an `.example` file). Reads files only; starts no process.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel) => readFileSync(join(root, rel), 'utf8');
const entries = read('.env.example')
  .split(/\r?\n/)
  .filter((l) => l.trim() !== '' && !l.startsWith('#'))
  .map((l) => l.split('=', 2));

// Where each name is read, so a name that nothing reads (or a renamed one) is caught.
const READ_BY = {
  SS_ENV: 'tools/lib/build-env.mjs',
  SS_SIGNING_KEY: 'packages/cli/src/config.ts',
  SS_SIGNING_KEY_ID: 'packages/cli/src/config.ts',
  CLOUDFLARE_API_TOKEN: '.github/workflows/deploy.yml',
  CLOUDFLARE_ACCOUNT_ID: '.github/workflows/deploy.yml',
};

describe('.env.example', () => {
  it('lists the variables the signing step, the build and the deploy read, and no others', () => {
    expect(entries.map(([name]) => name).sort()).toEqual(Object.keys(READ_BY).sort());
  });
  it('holds only a fake placeholder for each secret and the default for the mode', () => {
    for (const [name, value] of entries) {
      expect(name, name).toMatch(/^[A-Z][A-Z0-9_]*$/);
      expect(value, name).toBe(name === 'SS_ENV' ? 'local' : 'replace-me');
    }
  });
  it('names a variable only where code reads it', () => {
    for (const [name, file] of Object.entries(READ_BY)) {
      expect(read(file), `${name} in ${file}`).toContain(name);
    }
  });
  it('is not ignored, while .env and .env.* are', () => {
    const lines = read('.gitignore').split(/\r?\n/);
    expect(lines).toContain('.env');
    expect(lines).toContain('.env.*');
    expect(lines).toContain('!.env.example');
    expect(lines.indexOf('!.env.example')).toBeGreaterThan(lines.indexOf('.env.*'));
  });
});
