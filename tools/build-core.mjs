#!/usr/bin/env node
// Builds the browser bundle of @shapeshift/core (npm run build -w @shapeshift/core, and the first
// step of npm run sites:build):
//   packages/core/dist/shapeshift.js   ESM, minified, from src/index.ts
//   packages/core/dist/shapeshift.css  catalog.css with its @imports inlined, minified
// then prints a size report. The bundle is one file plus one stylesheet with no third-party
// origin (CLAUDE.md §3 portability rules); platform "browser" makes a stray node: import a build error.
import { build } from 'esbuild';
import { readFileSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, gzipSync } from 'node:zlib';

const core = resolve(dirname(fileURLToPath(import.meta.url)), '../packages/core');
const dist = join(core, 'dist');

// Gzip budgets in bytes, approved 2026-12-21 (D-80); the build fails over budget.
const BUDGET_GZIP = { 'shapeshift.js': 120 * 1024, 'shapeshift.css': 8 * 1024 };
const ENFORCE_BUDGET = true;
// An index.ts that exports only types bundles to nothing; say so instead of shipping it quietly.
const EMPTY_BUNDLE_BYTES = 2048;

rmSync(dist, { recursive: true, force: true }); // nothing stale from an older build survives
const shared = { bundle: true, minify: true, legalComments: 'none', logLevel: 'warning' };
await build({ ...shared, entryPoints: [join(core, 'src/index.ts')], platform: 'browser', format: 'esm', target: 'es2022', outfile: join(dist, 'shapeshift.js') });
await build({ ...shared, entryPoints: [join(core, 'src/catalog/catalog.css')], outfile: join(dist, 'shapeshift.css') });

const kb = (n) => `${(n / 1024).toFixed(1)} KB`;
let over = false;
console.log(`${'file'.padEnd(16)}${'raw'.padStart(10)}${'gzip'.padStart(10)}${'brotli'.padStart(10)}  budget (gzip)`);
for (const name of Object.keys(BUDGET_GZIP)) {
  const bytes = readFileSync(join(dist, name));
  const gzip = gzipSync(bytes, { level: 9 }).length;
  const budget = BUDGET_GZIP[name];
  const verdict = gzip <= budget ? 'within' : 'OVER';
  over ||= gzip > budget;
  console.log(`${name.padEnd(16)}${kb(bytes.length).padStart(10)}${kb(gzip).padStart(10)}${kb(brotliCompressSync(bytes).length).padStart(10)}  ${kb(budget)} ${verdict}${ENFORCE_BUDGET ? '' : ' (proposed, not enforced)'}`);
  if (bytes.length < EMPTY_BUNDLE_BYTES) console.log(`WARNING: ${name} is only ${bytes.length} bytes; packages/core/src/index.ts (or catalog.css) exports almost nothing`);
}
process.exitCode = ENFORCE_BUDGET && over ? 1 : 0;
