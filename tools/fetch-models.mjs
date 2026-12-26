#!/usr/bin/env node
// Downloads the model and WASM files in tools/models.lock.json at BUILD time, checks every SHA-256 and
// size against the lock, keeps them in models/ (git-ignored by a .gitignore written there), and copies
// each feature's files into the sites that offer it: sites/<site>/<into>/ (also git-ignored). The page
// never fetches from anywhere else: at runtime the head chunk loads them from its own origin and checks
// the hash again (packages/core/src/input/head/landmarker.ts).
//   node tools/fetch-models.mjs                 download what is missing, verify, copy
//   node tools/fetch-models.mjs --feature head  one feature (default: all)
//   node tools/fetch-models.mjs --check         no network: verify models/ and the site copies, exit 1 on any gap
// A hash or size mismatch, a failed download, or an installed package of another version than `requires`
// exits 1 and writes nothing for that file, so the build fails. Test overrides: SHAPESHIFT_MODELS_LOCK,
// SHAPESHIFT_MODELS_DIR, SHAPESHIFT_SITES_DIR (tools/lib/sites.mjs).
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sha256, siteCopyProblem, verified } from './lib/models-lock.mjs';
import { listSites, sitesDirOf } from './lib/sites.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const check = args.includes('--check');
const only = args.includes('--feature') ? args[args.indexOf('--feature') + 1] : undefined;
const lock = JSON.parse(readFileSync(resolve(process.env.SHAPESHIFT_MODELS_LOCK ?? join(root, 'tools/models.lock.json')), 'utf8'));
const cache = resolve(process.env.SHAPESHIFT_MODELS_DIR ?? join(root, 'models'));
const sitesDir = sitesDirOf(root);
const sites = listSites(sitesDir);

const problems = [];
const bad = (message) => {
  problems.push(message);
  console.error(`FAIL ${message}`);
};
const mb = (n) => `${(n / 1024 / 1024).toFixed(1)} MB`;
/** A folder whose own .gitignore ignores everything in it, itself included. */
function ignoreAll(dir) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, '.gitignore'), '*\n');
}

async function download(feature, file) {
  const url = new URL(file.url);
  const local = ['localhost', '127.0.0.1'].includes(url.hostname);
  if (url.protocol !== 'https:' && !local) throw new Error(`${file.url} is not https`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${file.url} answered ${res.status}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.length !== file.bytes) throw new Error(`${file.path}: downloaded ${bytes.length} bytes, the lock says ${file.bytes}`);
  const actual = sha256(bytes);
  if (actual !== file.sha256) throw new Error(`${file.path}: SHA-256 is ${actual}, the lock says ${file.sha256} (source: ${file.url})`);
  const to = join(cache, feature, file.path);
  mkdirSync(dirname(to), { recursive: true });
  writeFileSync(`${to}.part`, bytes);
  renameSync(`${to}.part`, to);
}

for (const [name, feature] of Object.entries(lock.features)) {
  if (only !== undefined && only !== name) continue;
  for (const [pkg, version] of Object.entries(feature.requires ?? {})) {
    const manifest = join(root, 'node_modules', pkg, 'package.json');
    if (!existsSync(manifest)) console.log(`note ${name}: ${pkg} is not installed, so its version was not checked (the lock needs ${version})`);
    else if (JSON.parse(readFileSync(manifest, 'utf8')).version !== version) bad(`${name}: ${pkg} ${JSON.parse(readFileSync(manifest, 'utf8')).version} is installed but the lock's files are for ${version}; JS and WASM must match`);
  }
  ignoreAll(cache);
  for (const file of feature.files) {
    const path = join(cache, name, file.path);
    if (verified(path, file).bytes === undefined) {
      if (check) {
        bad(`${name}/${file.path} ${verified(path, file).why} in ${cache}`);
        continue;
      }
      rmSync(path, { force: true });
      try {
        await download(name, file);
        console.log(`got  ${name}/${file.path} ${mb(file.bytes)} sha256 ${file.sha256.slice(0, 12)}`);
      } catch (e) {
        bad(`${name}/${file.path}: ${e instanceof Error ? e.message : String(e)}`);
        continue;
      }
    } else console.log(`ok   ${name}/${file.path} ${mb(file.bytes)} (already here)`);
    for (const site of feature.sites) {
      if (!sites.includes(site)) {
        console.log(`note ${name}: sites/${site} is not a site here, skipped`);
        continue;
      }
      const to = join(sitesDir, site, feature.into, file.path);
      if (check) {
        const problem = siteCopyProblem(sitesDir, site, feature, file); // the same check deploy/stage.mjs makes
        if (problem !== undefined) bad(problem);
        continue;
      }
      ignoreAll(join(sitesDir, site, feature.into));
      mkdirSync(dirname(to), { recursive: true });
      copyFileSync(path, to);
    }
  }
}
if (problems.length === 0) console.log(`fetch-models ${check ? 'check' : 'done'}: every file matches the lock`);
else console.error(`fetch-models FAILED: ${problems.length} problem(s)`);
process.exitCode = problems.length === 0 ? 0 : 1;
