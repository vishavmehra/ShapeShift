// tools/update-models-lock.mjs (gap T-446): reports drift and writes nothing by default; --write fills in a new entry or a moved hash and keeps every other
// field; a failed download writes nothing. A local server stands in for the origins (the tool fetches https, or localhost for tests).
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';

const run = promisify(execFile);
const script = join(dirname(fileURLToPath(import.meta.url)), '..', 'update-models-lock.mjs');
const sha = (b) => createHash('sha256').update(b).digest('hex');
const A = Buffer.from('model bytes A');
const B = Buffer.from('wasm bytes B, new version');
const C = Buffer.from('a file the lock does not know yet');
const cleanup = [];
afterEach(async () => {
  for (const f of cleanup.splice(0)) await f();
});

/** A server for /a.bin, /b.bin and /c.bin (and 404 for the rest), and a lock in a throwaway folder. */
async function rig(files) {
  const server = createServer((req, res) => {
    const body = { '/a.bin': A, '/b.bin': B, '/c.bin': C }[req.url ?? ''];
    res.statusCode = body === undefined ? 404 : 200;
    res.end(body);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const dir = mkdtempSync(join(tmpdir(), 'update-lock-'));
  cleanup.push(async () => {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const lockPath = join(dir, 'lock.json');
  const lock = { lockVersion: 1, features: { t: { about: 'kept', sites: ['s1'], into: 'x', files: files(base) } } };
  writeFileSync(lockPath, JSON.stringify(lock, null, 2));
  const go = async (...args) => {
    try {
      const r = await run(process.execPath, [script, ...args], { env: { ...process.env, SHAPESHIFT_MODELS_LOCK: lockPath } });
      return { code: 0, out: `${r.stdout}${r.stderr}` };
    } catch (e) {
      return { code: e.code, out: `${e.stdout ?? ''}${e.stderr ?? ''}` };
    }
  };
  return { go, text: () => readFileSync(lockPath, 'utf8'), json: () => JSON.parse(readFileSync(lockPath, 'utf8')) };
}
const entries = (base) => [
  { path: 'a.bin', url: `${base}/a.bin`, sha256: sha(A), bytes: A.length, licence: 'MIT' },
  { path: 'b.bin', url: `${base}/b.bin`, sha256: sha(Buffer.from('the old b')), bytes: 9, licence: 'Apache-2.0' },
  { path: 'c.bin', url: `${base}/c.bin`, licence: 'MIT' },
];

describe('report mode', () => {
  it('names each file same, CHANGED or NEW, exits 1, and leaves the lock byte for byte as it was', async () => {
    const r = await rig(entries);
    const before = r.text();
    const out = await r.go();
    expect(out.code).toBe(1);
    expect(out.out).toMatch(/^same\s+t\/a\.bin/m);
    expect(out.out).toMatch(/^CHANGED t\/b\.bin 9 B [0-9a-f]{12} -> \d+ B [0-9a-f]{12}/m);
    expect(out.out).toMatch(/^NEW\s+t\/c\.bin/m);
    expect(out.out).toContain('Nothing was written');
    expect(r.text()).toBe(before);
  });
});

describe('--write', () => {
  it('fills in a new entry and a moved hash, keeps every other field, and a second run finds nothing to do', async () => {
    const r = await rig(entries);
    const out = await r.go('--write');
    expect(out.code).toBe(0);
    const [a, b, c] = r.json().features.t.files;
    expect(a).toEqual({ path: 'a.bin', url: expect.any(String), sha256: sha(A), bytes: A.length, licence: 'MIT' });
    expect(b).toMatchObject({ sha256: sha(B), bytes: B.length, licence: 'Apache-2.0' });
    expect(c).toMatchObject({ sha256: sha(C), bytes: C.length, licence: 'MIT' });
    expect(r.json().features.t).toMatchObject({ about: 'kept', sites: ['s1'], into: 'x' });
    const again = await r.go();
    expect(again.code).toBe(0);
    expect(again.out).not.toMatch(/CHANGED|NEW/);
  });
  it('writes nothing when a download fails, even with --write, and exits 2', async () => {
    const r = await rig((base) => [...entries(base), { path: 'gone.bin', url: `${base}/gone.bin`, sha256: sha(A), bytes: A.length, licence: 'MIT' }]);
    const before = r.text();
    const out = await r.go('--write');
    expect(out.code).toBe(2);
    expect(out.out).toMatch(/FAIL t\/gone\.bin: .* answered 404/);
    expect(out.out).toContain('nothing written');
    expect(r.text()).toBe(before);
  });
});

describe('refusals', () => {
  it('does not fetch a url that is not https, unless it is localhost', async () => {
    const r = await rig(() => [{ path: 'x.bin', url: 'http://models.example.net/x.bin', sha256: sha(A), bytes: A.length, licence: 'MIT' }]);
    const out = await r.go();
    expect(out.code).toBe(2);
    expect(out.out).toMatch(/FAIL t\/x\.bin: .* is not https/);
  });
  it('exits 2 for a feature the lock does not have', async () => {
    const r = await rig(entries);
    const out = await r.go('--feature', 'nope');
    expect(out.code).toBe(2);
    expect(out.out).toMatch(/no feature named nope/);
  });
});
