#!/usr/bin/env node
// npm run sites:build (CLAUDE.md §8.1). Needs the pinned upstream clone (AGENTIC_WEB_CLONE, default
// .cache/agentic-web; get it with `bash tools/fetch-upstream.sh <dir>`). For every site that has a .hocon network:
//   1. rebuild its network and discovery files with the pinned upstream build_network.mjs
//   2. copy the engine into sites/<site>/shapeshift/: shapeshift.js and shapeshift.css (from
//      tools/build-core.mjs) and audit-axe.js (axe-core, self-hosted: the sandbox audit loads it
//      by URL, never from a CDN). These three files are generated and gitignored.
// Last, the runtime integrity check proves sites/*/runtime/ is still byte-identical to the pin.
// Nothing is ever written into runtime/.
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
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
];
const sitesDir = join(root, 'sites');
const sites = readdirSync(sitesDir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => join(sitesDir, e.name));
for (const dir of sites) {
  const hocons = readdirSync(dir).filter((f) => f.endsWith('.hocon'));
  if (hocons.length === 0) continue;
  const name = dir.slice(sitesDir.length + 1);
  for (const hocon of hocons) {
    const manifest = existsSync(join(dir, 'agent-manifest.json')) ? ['--manifest', 'agent-manifest.json'] : [];
    const r = node(buildNetwork, [hocon, ...manifest], dir);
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
