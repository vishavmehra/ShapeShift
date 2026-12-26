// tools/fetch-models.mjs: it downloads what the lock lists, fails the build on any mismatch, keeps
// nothing that did not match, and copies into the sites. A local server stands in for the origins.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';

const run = promisify(execFile);
const script = join(dirname(fileURLToPath(import.meta.url)), '..', 'fetch-models.mjs');
const sha = (b) => createHash('sha256').update(b).digest('hex');
const A = Buffer.from('model bytes A');
const B = Buffer.from('wasm bytes B');
const cleanup = [];
afterEach(async () => {
  for (const f of cleanup.splice(0)) await f();
});

async function rig(over = {}) {
  let hits = 0;
  const files = { '/a.bin': A, '/b.bin': B };
  const server = createServer((req, res) => {
    hits += 1;
    const body = files[req.url ?? ''];
    res.statusCode = body === undefined ? 404 : 200;
    res.end(body);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const dir = mkdtempSync(join(tmpdir(), 'fetch-models-'));
  cleanup.push(async () => {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  });
  mkdirSync(join(dir, 'sites', 's1'), { recursive: true });
  writeFileSync(join(dir, 'sites', 's1', 'agent-manifest.json'), '{}');
  const lock = {
    lockVersion: 1,
    features: {
      t: {
        sites: ['s1', 'not-a-site'],
        into: 'shapeshift/models',
        files: [
          { path: 'a.bin', url: `${base}/a.bin`, sha256: sha(A), bytes: A.length, licence: 'x', ...over.a },
          { path: 'w/b.bin', url: `${base}/b.bin`, sha256: sha(B), bytes: B.length, licence: 'x', ...over.b },
        ],
      },
    },
  };
  writeFileSync(join(dir, 'lock.json'), JSON.stringify(lock));
  const env = { ...process.env, SHAPESHIFT_MODELS_LOCK: join(dir, 'lock.json'), SHAPESHIFT_MODELS_DIR: join(dir, 'models'), SHAPESHIFT_SITES_DIR: join(dir, 'sites') };
  const go = async (...args) => {
    try {
      const r = await run(process.execPath, [script, ...args], { env });
      return { code: 0, out: `${r.stdout}${r.stderr}` };
    } catch (e) {
      return { code: e.code ?? 1, out: `${e.stdout ?? ''}${e.stderr ?? ''}` };
    }
  };
  return { dir, go, hits: () => hits };
}

describe('fetch-models', () => {
  it('downloads, verifies, caches and copies into the sites, and never re-downloads a file that matches', async () => {
    const r = await rig();
    expect((await r.go()).code).toBe(0);
    expect(readFileSync(join(r.dir, 'models', 't', 'a.bin'))).toEqual(A);
    expect(readFileSync(join(r.dir, 'sites', 's1', 'shapeshift', 'models', 'w', 'b.bin'))).toEqual(B);
    expect(readFileSync(join(r.dir, 'models', '.gitignore'), 'utf8')).toBe('*\n');
    expect(readFileSync(join(r.dir, 'sites', 's1', 'shapeshift', 'models', '.gitignore'), 'utf8')).toBe('*\n');
    expect(r.hits()).toBe(2);
    const again = await r.go();
    expect(again.code).toBe(0);
    expect(r.hits()).toBe(2);
  });

  it('a download whose SHA-256 differs from the lock fails the build and leaves no file behind', async () => {
    const r = await rig({ a: { sha256: sha(Buffer.from('something else')) } });
    const out = await r.go();
    expect(out.code).toBe(1);
    expect(out.out).toMatch(/a\.bin: SHA-256 is [0-9a-f]{64}, the lock says/);
    expect(existsSync(join(r.dir, 'models', 't', 'a.bin'))).toBe(false);
    expect(existsSync(join(r.dir, 'models', 't', 'a.bin.part'))).toBe(false);
    expect(existsSync(join(r.dir, 'sites', 's1', 'shapeshift', 'models', 'a.bin'))).toBe(false);
  });

  it('a wrong size, a 404 and a non-https remote all fail', async () => {
    expect((await (await rig({ a: { bytes: 3 } })).go()).out).toMatch(/downloaded \d+ bytes, the lock says 3/);
    expect((await (await rig({ a: { url: 'http://127.0.0.1:1/none' } })).go()).code).toBe(1);
    expect((await (await rig({ a: { url: 'http://example.com/a.bin' } })).go()).out).toMatch(/is not https/);
  });

  it('a cached file that was changed is downloaded again and replaced', async () => {
    const r = await rig();
    await r.go();
    writeFileSync(join(r.dir, 'models', 't', 'a.bin'), 'tampered');
    expect((await r.go()).code).toBe(0);
    expect(readFileSync(join(r.dir, 'models', 't', 'a.bin'))).toEqual(A);
    expect(r.hits()).toBe(3);
  });

  it('--check uses no network: it fails when files are missing or changed and passes when they match', async () => {
    const r = await rig();
    const before = await r.go('--check');
    expect(before.code).toBe(1);
    expect(before.out).toMatch(/t\/a\.bin missing/);
    expect(r.hits()).toBe(0);
    await r.go();
    expect((await r.go('--check')).code).toBe(0);
    writeFileSync(join(r.dir, 'sites', 's1', 'shapeshift', 'models', 'a.bin'), 'tampered!!!!!!');
    const after = await r.go('--check');
    expect(after.code).toBe(1);
    expect(after.out).toMatch(/sites\/s1\/shapeshift\/models\/a\.bin/);
  });
});

describe('the real lock', () => {
  it('lists the head files with a 64-hex hash, a size and a source each, and every wasm file next to the model on the same site list', () => {
    const lock = JSON.parse(readFileSync(join(dirname(script), 'models.lock.json'), 'utf8'));
    const head = lock.features.head;
    expect(head.files.map((f) => f.path)).toEqual(['face_landmarker.task', 'wasm/vision_wasm_internal.js', 'wasm/vision_wasm_internal.wasm']);
    for (const f of head.files) {
      expect(f.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(f.bytes).toBeGreaterThan(1000);
      expect(f.bytes).toBeLessThan(25 * 1024 * 1024); // one Cloudflare Pages file
      expect(f.url).toMatch(/^https:\/\/(storage\.googleapis\.com\/mediapipe-models|cdn\.jsdelivr\.net\/npm\/@mediapipe\/tasks-vision@1\.5\.0)\//);
      expect(f.licence).toBe('Apache-2.0');
    }
    expect(head.requires).toEqual({ '@mediapipe/tasks-vision': '1.5.0' });
  });
});
