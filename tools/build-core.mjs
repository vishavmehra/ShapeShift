#!/usr/bin/env node
// Builds the browser bundle of @shapeshift/core (npm run build -w @shapeshift/core, and the first
// step of npm run sites:build):
//   packages/core/dist/shapeshift.js   ESM, minified, from src/index.ts
//   packages/core/dist/shapeshift.css  catalog.css with its @imports inlined, minified
// then prints a size report. The bundle is one file plus one stylesheet with no third-party
// origin (CLAUDE.md §3 portability rules); platform "browser" makes a stray node: import a build error.
import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync } from 'node:zlib';
import { BUILD_INFO_FILE, BuildEnvError, buildEnv, buildInfoOf } from './lib/build-env.mjs';
import { BUDGET_GZIP, budgetVerdict, gzipSize } from './lib/bundle-budget.mjs';
import { publicDefines } from './lib/build-public.mjs';

const core = resolve(dirname(fileURLToPath(import.meta.url)), '../packages/core');
const dist = join(core, 'dist');

// Gzip budgets: tools/lib/bundle-budget.mjs (D-80). NEW-40: they bind the production build, which fails over budget. A local or preview build
// (faults and the debug panel in) prints its size and exits 0; deploy/stage.mjs and check:production-build hold what goes live to the budget.
// An index.ts that exports only types bundles to nothing; say so instead of shipping it quietly.
const EMPTY_BUNDLE_BYTES = 2048;

// First, before anything is deleted: a production build with faults or debug on stops here (env.template.md section 5).
let env;
let publics; // the public constants of packages/core/src/config/build-env.ts (the environment name and the public signing key; T-280)
try {
  env = buildEnv();
  publics = publicDefines(env.name);
} catch (error) {
  if (!(error instanceof BuildEnvError)) throw error;
  console.error(`FAIL build environment: ${error.message}`);
  process.exit(1);
}
console.log(`build environment: ${env.name}, ?ss_fault ${env.allowFaults ? 'allowed' : 'off'}, ?ss_debug panel ${env.debug ? 'in' : 'out'}`);

rmSync(dist, { recursive: true, force: true }); // nothing stale from an older build survives
const shared = { bundle: true, minify: true, legalComments: 'none', logLevel: 'warning' };
await build({ ...shared, define: { ...env.define, ...publics }, entryPoints: [join(core, 'src/index.ts')], platform: 'browser', format: 'esm', target: 'es2022', outfile: join(dist, 'shapeshift.js') });
await build({ ...shared, entryPoints: [join(core, 'src/catalog/catalog.css')], outfile: join(dist, 'shapeshift.css') });
// What this build allowed, beside the bundle (tools/lib/build-env.mjs): deploy/stage.mjs refuses a bundle that is not production.
// Written only after both builds worked, so a failed build never leaves a record that says it was fine.
writeFileSync(join(dist, BUILD_INFO_FILE), `${JSON.stringify(buildInfoOf(env))}\n`);

const kb = (n) => `${(n / 1024).toFixed(1)} KB`;
let over = false;
console.log(`${'file'.padEnd(16)}${'raw'.padStart(10)}${'gzip'.padStart(10)}${'brotli'.padStart(10)}  budget (gzip)`);
for (const name of Object.keys(BUDGET_GZIP)) {
  const bytes = readFileSync(join(dist, name));
  const gzip = gzipSize(bytes);
  const budget = BUDGET_GZIP[name];
  const verdict = budgetVerdict(gzip, budget, env.name);
  over ||= verdict.fails;
  console.log(`${name.padEnd(16)}${kb(bytes.length).padStart(10)}${kb(gzip).padStart(10)}${kb(brotliCompressSync(bytes).length).padStart(10)}  ${kb(budget)} ${verdict.text}`);
  if (bytes.length < EMPTY_BUNDLE_BYTES) console.log(`WARNING: ${name} is only ${bytes.length} bytes; packages/core/src/index.ts (or catalog.css) exports almost nothing`);
}
process.exitCode = over ? 1 : 0;

// The lazy voice chunk and its worker (packages/core/voice-entry): a build of its own, after the bundle above, so none of
// it can enter shapeshift.js; it checks that itself. Not part of the budget above: it loads only when a visitor turns voice on.
const voice = spawnSync(process.execPath, [join(core, 'voice-entry/build.mjs')], { stdio: 'inherit' });
if (voice.status !== 0) process.exitCode = 1;
