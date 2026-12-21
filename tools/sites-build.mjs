#!/usr/bin/env node
// npm run sites:build (CLAUDE.md §8.1). Needs the pinned upstream clone (AGENTIC_WEB_CLONE, default
// .cache/agentic-web; get it with `bash tools/fetch-upstream.sh <dir>`). For every folder under sites/ that has an
// agent-manifest.json (see tools/lib/sites.mjs; `--list` prints them and exits):
//   1. rebuild each of its .hocon networks and the discovery files with the pinned upstream build_network.mjs
//   2. copy the engine into sites/<site>/shapeshift/: shapeshift.js and shapeshift.css (from
//      tools/build-core.mjs) and audit-axe.js (axe-core, self-hosted: the sandbox audit loads it
//      by URL, never from a CDN), plus catalog.schema.json and en.json (the catalog schema and the copy
//      table the engine's startSite loads; it fails closed without them). The first three are
//      generated and gitignored (D-80). The two JSON files are small, committed and not ignored, so the
//      CI step "Generated site files are committed" proves they are current.
// Last, the runtime integrity check proves sites/*/runtime/ is still byte-identical to the pin.
// Nothing is ever written into runtime/.
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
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
// The pages' CSP has no 'unsafe-eval': never copy a bundle that compiles code from a string.
const evalCheck = node(join(root, 'tools/check-no-eval.mjs'), [join(dist, 'shapeshift.js')]);
if (evalCheck.code !== 0) fail(evalCheck.out.trim());
const engine = [
  [join(dist, 'shapeshift.js'), 'shapeshift.js'],
  [join(dist, 'shapeshift.css'), 'shapeshift.css'],
  [join(root, 'node_modules/axe-core/axe.min.js'), 'audit-axe.js'],
  [join(root, 'packages/core/schemas/catalog.schema.json'), 'catalog.schema.json'],
  [join(root, 'packages/core/src/copy/en.json'), 'en.json'],
];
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
  mkdirSync(join(dir, 'shapeshift'), { recursive: true });
  for (const [from, to] of engine) copyFileSync(from, join(dir, 'shapeshift', to));
  console.log(`engine    sites/${name}/shapeshift/ (${engine.map(([, to]) => to).join(', ')})`);
}

const integrity = node(join(root, 'tools/check-runtime-integrity.mjs'));
console.log(integrity.out.trim());
if (integrity.code !== 0) fail('a runtime/ folder differs from the pin');
