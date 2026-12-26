#!/usr/bin/env node
// Recomputes the bytes and SHA-256 of every file in tools/models.lock.json from its url (gap T-446, docs/assets.md "Hash models"). Pinning only means
// something if a hash cannot change by accident, so by default this REPORTS and writes nothing:
//   node tools/update-models-lock.mjs                  report: same, NEW (an entry with no sha256 or bytes) or CHANGED (old and new, short)
//   node tools/update-models-lock.mjs --feature head   one feature
//   node tools/update-models-lock.mjs --write          also rewrite the lock (a new file, or a source you chose to move); exit 0
// Without --write the exit code is 1 when anything is NEW or CHANGED, 2 for a failed download, so a scheduled run notices upstream drift. After --write,
// read `git diff tools/models.lock.json` (the first write also re-wraps the short inline objects) and the licence of what changed before committing; fetch-models.mjs then holds every build to the new hash.
// Add a file by writing { "path", "url", "licence" } in the lock and running this with --write. Only https (or localhost, for tests) is fetched.
// Test override: SHAPESHIFT_MODELS_LOCK.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const write = args.includes('--write');
const only = args.includes('--feature') ? args[args.indexOf('--feature') + 1] : undefined;
const lockPath = resolve(process.env.SHAPESHIFT_MODELS_LOCK ?? join(root, 'tools/models.lock.json'));
const lock = JSON.parse(readFileSync(lockPath, 'utf8'));
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const short = (hash) => (typeof hash === 'string' && hash !== '' ? hash.slice(0, 12) : 'none');

async function fetchBytes(file) {
  const url = new URL(file.url);
  if (url.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(url.hostname)) throw new Error(`${file.url} is not https`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${file.url} answered ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

let drift = 0;
let failed = 0;
const features = Object.entries(lock.features ?? {}).filter(([name]) => only === undefined || name === only);
if (features.length === 0) {
  console.error(`FAIL no feature ${only === undefined ? 'in the lock' : `named ${only}`}`);
  process.exit(2);
}
for (const [name, feature] of features) {
  for (const file of feature.files) {
    const label = `${name}/${file.path}`;
    try {
      const bytes = await fetchBytes(file);
      const next = { bytes: bytes.length, sha256: sha256(bytes) };
      const isNew = file.sha256 === undefined || file.bytes === undefined;
      if (!isNew && file.sha256 === next.sha256 && file.bytes === next.bytes) {
        console.log(`same    ${label} sha256 ${short(next.sha256)}`);
        continue;
      }
      drift += 1;
      console.log(`${isNew ? 'NEW    ' : 'CHANGED'} ${label} ${isNew ? '' : `${file.bytes} B ${short(file.sha256)} -> `}${next.bytes} B ${short(next.sha256)}`);
      if (write) Object.assign(file, next);
    } catch (e) {
      failed += 1;
      console.error(`FAIL ${label}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}
if (write && failed === 0) {
  writeFileSync(lockPath, `${JSON.stringify(lock, null, 2)}\n`);
  console.log(`wrote ${lockPath}: ${drift} file(s) updated. Review the diff and each licence before committing.`);
} else if (write) console.error('nothing written: a download failed, and a half-updated lock is worse than none');
else if (drift > 0) console.log(`${drift} file(s) differ from the lock. Nothing was written; run with --write after reading the changes above.`);
process.exitCode = failed > 0 ? 2 : write || drift === 0 ? 0 : 1;
