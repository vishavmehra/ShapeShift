#!/usr/bin/env node
// npm run sites:build (CLAUDE.md §8.1). Needs the pinned upstream clone (AGENTIC_WEB_CLONE, default
// .cache/agentic-web; get it with `bash tools/fetch-upstream.sh <dir>`). For every folder under sites/ that has an
// agent-manifest.json (see tools/lib/sites.mjs; `--list` prints them and exits):
//   1. rebuild each of its .hocon networks and the discovery files with the pinned upstream build_network.mjs
//   1b. write sites/<site>/prompt-versions.json from the HOCON prompt headers (tools/lib/prompt-versions.mjs; committed, never hand-edited):
//      the label registry the page glue hands to the engine for the ss.turn span (T-645)
//   2. copy the engine into sites/<site>/shapeshift/: shapeshift.js and shapeshift.css (from
//      tools/build-core.mjs) and audit-axe.js (axe-core, self-hosted: the sandbox audit loads it
//      by URL, never from a CDN), plus catalog.schema.json, en.json and hi.json (the catalog schema and the copy
//      tables the engine's startSite loads, English and Hindi; it fails closed without en.json). The first three are
//      generated and gitignored (D-80). So is shapeshift-head.js, the lazy head-pointer chunk
//      (packages/core/head-entry; its model and WASM come from tools/fetch-models.mjs). The JSON files
//      are small, committed and not ignored, so the CI step "Generated site files are committed" proves they are current.
//      build-info.json (gitignored like the bundle) records the build environment: SS_ENV and whether ?ss_fault is allowed. deploy/stage.mjs
//      and `npm run check:production-build` refuse a site whose record is not production. A production build is SS_ENV=production,
//      set before `npm run sites:build`; without it the build is local (faults allowed), which the browser suites need.
// Last, the runtime integrity check proves sites/*/runtime/ is still byte-identical to the pin.
// Nothing is ever written into runtime/.
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BUILD_INFO_FILE } from './lib/build-env.mjs';
import { VERSIONS_FILE, writeVersions } from './lib/prompt-versions.mjs';
import { listSites, sitesDirOf } from './lib/sites.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const sitesDir = sitesDirOf(root);
const sites = listSites(sitesDir);
if (process.argv.includes('--list')) {
  console.log(sites.join('\n'));
  process.exit(0);
}
const pin = JSON.parse(readFileSync(join(root, 'tools/runtime-integrity.json'), 'utf8'));
const clone = resolve(root, process.env.AGENTIC_WEB_CLONE ?? '.cache/agentic-web');
const buildNetwork = join(clone, 'skills/agentify-website/scripts/build_network.mjs');
const tail = (text, n = 40) => text.trim().split('\n').slice(0, n).join('\n');
const node = (script, args = [], cwd = root) => {
  const r = spawnSync(process.execPath, [script, ...args], { cwd, encoding: 'utf8' });
  return { code: r.status ?? 1, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
};
const fail = (message) => {
  console.error(`sites:build FAILED: ${message}`);
  process.exit(1);
};

// The pinned clone first, so nothing is built from the wrong upstream.
if (sites.length === 0) fail(`no folder with an agent-manifest.json under ${sitesDir}`);
let head = '';
try {
  head = execFileSync('git', ['-C', clone, 'rev-parse', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
} catch {
  /* reported below */
}
if (head !== pin.commit || !existsSync(buildNetwork)) {
  fail(`${clone} is not a checkout of the pinned commit ${pin.commit}. Run: bash tools/fetch-upstream.sh <dir>, then set AGENTIC_WEB_CLONE=<dir>`);
}

const bundle = node(join(root, 'tools/build-core.mjs'));
console.log(bundle.out.trim());
if (bundle.code !== 0) fail('the core bundle did not build');

const dist = join(root, 'packages/core/dist');
// The head-pointer chunk is a build of its own, after the bundle (which empties dist/), so none of it can enter
// shapeshift.js. Until @mediapipe/tasks-vision is installed it builds nothing and says so.
const headChunk = node(join(root, 'packages/core/head-entry/build.mjs'));
console.log(headChunk.out.trim());
if (headChunk.code !== 0) fail('the head-pointer chunk did not build');
// The pages' CSP has no 'unsafe-eval': never copy a bundle that compiles code from a string.
const evalCheck = node(join(root, 'tools/check-no-eval.mjs'), [join(dist, 'shapeshift.js')]);
if (evalCheck.code !== 0) fail(evalCheck.out.trim());
const engine = [
  [join(dist, 'shapeshift.js'), 'shapeshift.js'],
  [join(dist, 'shapeshift.css'), 'shapeshift.css'],
  [join(dist, BUILD_INFO_FILE), BUILD_INFO_FILE], // what the build allowed (faults on or off): deploy/stage.mjs reads it
  [join(root, 'node_modules/axe-core/axe.min.js'), 'audit-axe.js'],
  [join(root, 'packages/core/schemas/catalog.schema.json'), 'catalog.schema.json'],
  [join(root, 'packages/core/src/copy/en.json'), 'en.json'],
  [join(root, 'packages/core/src/copy/hi.json'), 'hi.json'],
];
if (existsSync(join(dist, 'shapeshift-head.js'))) engine.push([join(dist, 'shapeshift-head.js'), 'shapeshift-head.js']);
// The lazy voice chunk and its worker (packages/core/voice-entry, built by tools/build-core.mjs). Their model and ONNX
// runtime come from tools/fetch-models.mjs --feature voice into sites/<site>/shapeshift/models (hotel and taxi).
for (const name of ['shapeshift-voice.js', 'shapeshift-voice-worker.js']) if (existsSync(join(dist, name))) engine.push([join(dist, name), name]);
for (const [from] of engine) if (!existsSync(from)) fail(`${from} is missing, so there is nothing to copy into the sites`);
for (const name of sites) {
  const dir = join(sitesDir, name);
  const hocons = readdirSync(dir).filter((f) => f.endsWith('.hocon'));
  if (hocons.length === 0) console.log(`WARNING: sites/${name} has an agent-manifest.json but no .hocon network, so no network was built`);
  for (const hocon of hocons) {
    const r = node(buildNetwork, [hocon, '--manifest', 'agent-manifest.json'], dir);
    if (r.code !== 0) fail(`build_network.mjs ${hocon} (sites/${name})\n${tail(r.out)}`);
    for (const line of r.out.split('\n').filter((l) => l.startsWith('WARNING:'))) console.log(`  ${line}`);
    console.log(`network   sites/${name}/${hocon}`);
  }
  const versions = writeVersions(dir);
  if (versions.problems.length > 0) fail(`${VERSIONS_FILE} (sites/${name})\n${versions.problems.join('\n')}`);
  if (versions.label !== null) console.log(`prompts   sites/${name}/${VERSIONS_FILE} (front: ${versions.label})`);
  mkdirSync(join(dir, 'shapeshift'), { recursive: true });
  for (const [from, to] of engine) copyFileSync(from, join(dir, 'shapeshift', to));
  console.log(`engine    sites/${name}/shapeshift/ (${engine.map(([, to]) => to).join(', ')})`);
}

const integrity = node(join(root, 'tools/check-runtime-integrity.mjs'));
console.log(integrity.out.trim());
if (integrity.code !== 0) fail('a runtime/ folder differs from the pin');
