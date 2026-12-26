#!/usr/bin/env node
// Runtime integrity on a DEPLOYED origin (docs/submission.md section 10, gap C/11.10): fetches every file listed in tools/runtime-integrity.json from
// <origin>/runtime/<file> and compares its SHA-256 with the pin. A file the host changed (a minifier, an injected script) or lost shows up here;
// tools/check-runtime-integrity.mjs proves only the files in the repository. Read only: GET requests, no cookie, no model call, nothing printed but
// file names and short hash prefixes.
//   node deploy/check-deployed-integrity.mjs <site>                  the production origin of <site> (sites/steward/data/peers.json)
//   node deploy/check-deployed-integrity.mjs <site> --base <url>     any origin (a preview, or http://127.0.0.1:<port> for a rehearsal)
// Exit 0 when every pinned file is served with the pinned bytes, 1 when not, 2 for a usage error.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { prodOrigins } from '../tools/lib/dev-origins.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const POOL = 8;
const SHA = /^[0-9a-f]{64}$/;

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** The pinned { file: sha256 } map; throws when the JSON is not well formed (an empty or odd pin must not pass). */
export function loadPin(path = join(ROOT, 'tools', 'runtime-integrity.json')) {
  const files = JSON.parse(readFileSync(path, 'utf8'))?.files;
  const names = files && typeof files === 'object' ? Object.keys(files) : [];
  if (names.length === 0 || !names.every((n) => SHA.test(files[n]))) throw new Error('tools/runtime-integrity.json has no usable files map');
  return files;
}

/** Fetches every pinned file from `${base}/runtime/` and compares the bytes. Returns { matched, problems: string[] }. */
export async function checkDeployedRuntime(base, files, fetchFn = fetch) {
  const names = Object.keys(files).sort();
  const problems = [];
  let matched = 0;
  const queue = [...names];
  await Promise.all(Array.from({ length: Math.min(POOL, names.length) }, async () => {
    for (let name = queue.shift(); name !== undefined; name = queue.shift()) {
      const url = `${base.replace(/\/$/, '')}/runtime/${name.split('/').map(encodeURIComponent).join('/')}`;
      try {
        const res = await fetchFn(url, { redirect: 'manual', headers: { 'Cache-Control': 'no-cache' } });
        if (res.status !== 200) {
          await res.body?.cancel().catch(() => undefined);
          problems.push(`MISSING runtime/${name} (status ${res.status})`);
          continue;
        }
        const got = sha256(Buffer.from(await res.arrayBuffer()));
        if (got === files[name]) matched += 1;
        else problems.push(`CHANGED runtime/${name} (expected ${files[name].slice(0, 12)}..., got ${got.slice(0, 12)}...)`);
      } catch (err) {
        problems.push(`UNREACHABLE runtime/${name} (${err instanceof Error ? err.message : 'error'})`);
      }
    }
  }));
  return { matched, problems: problems.sort() };
}

async function main(argv) {
  const value = (n) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : undefined);
  const site = argv.find((a, i) => !a.startsWith('--') && argv[i - 1] !== '--base');
  const base = (value('--base') ?? (site ? prodOrigins(ROOT)[site] : '') ?? '').replace(/\/$/, '');
  if (!/^https?:\/\//.test(base)) {
    console.error('usage: node deploy/check-deployed-integrity.mjs <site> [--base url]   (no base URL known)');
    return 2;
  }
  const { protocol, hostname } = new URL(base);
  if (protocol !== 'https:' && !/^(localhost|127\.0\.0\.1)$/.test(hostname)) {
    console.error('refusing a plain-http base');
    return 2;
  }
  const files = loadPin();
  const { matched, problems } = await checkDeployedRuntime(base, files);
  for (const line of problems) console.log(`FAIL ${line}`);
  const total = Object.keys(files).length;
  console.log(problems.length === 0 ? `deployed integrity: PASS, ${matched}/${total} runtime files equal the pin (${base})` : `deployed integrity: ${problems.length} FAILED, ${matched}/${total} equal the pin (${base})`);
  return problems.length === 0 ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) process.exit(await main(process.argv.slice(2)));
