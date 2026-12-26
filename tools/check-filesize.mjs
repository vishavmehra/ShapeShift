#!/usr/bin/env node
// File size limits (CLAUDE.md 4.4, gaps T-584, T-614). Counted in lines.
//   source   at most 450 lines (FAIL above); over 300 is a WARN: split by responsibility, not alphabetically
//   tests    over 600 lines is a WARN: split by behaviour group (a test file has no hard limit)
// Source is the engine, the CLI, the proxy (src, functions, scripts), the build tools and the deploy scripts. Generated
// folders, the vendored runtime and node_modules are skipped. A WARN never fails the run; the hard limit does.
//   modules  each folder of packages/core/src, and each .ts file at its top (boot.ts, index.ts), has a line budget in
//            tools/module-budgets.json (non-test .ts lines of the whole folder). FAIL over the budget, FAIL for a module with no
//            entry (a new folder needs a number and a reason), FAIL for an entry whose module is gone. A ratchet: raising a number
//            needs a row in docs/decisions.md (lead decision 2026-12-24, option B; the numbers are architecture.md 21 re-measured).
//   node tools/check-filesize.mjs [--root <repo folder>]       default: the repository this file is in
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { collect } from './lib/static-scan.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const rootArg = process.argv.indexOf('--root');
const root = resolve(rootArg === -1 ? join(here, '..') : (process.argv[rootArg + 1] ?? '.'));
const SOURCE_SOFT = 300;
const SOURCE_HARD = 450;
const TEST_SOFT = 600;
const SKIP = ['node_modules', 'dist', '.wrangler', '.cache', 'test-results', 'runtime', 'shapeshift', '__transcripts__', '.remember'];
const SOURCE_DIRS = [
  'packages/core/src', 'packages/core/voice-entry', 'packages/core/head-entry', 'packages/cli/src',
  'packages/proxy/src', 'packages/proxy/functions', 'packages/proxy/scripts', 'tools', 'deploy',
];
const TEST_DIRS = ['packages/core/test', 'packages/cli/test', 'packages/proxy/test', 'tools/test', 'deploy/test', 'tests'];
const isTest = (rel) => /(?:^|\/)tests?\//.test(rel) || /\.(?:test|spec|pw)\.[cm]?[jt]s$/.test(rel);
const rel = (file) => relative(root, file).replace(/\\/g, '/');
const lines = (file) => {
  const text = readFileSync(file, 'utf8');
  return text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
};

const BUDGETS_FILE = 'tools/module-budgets.json';
const CORE_SRC = 'packages/core/src';

/** { module: lines }: the .ts lines under each folder of packages/core/src, and each .ts file at its top. */
function moduleSizes(dir) {
  const sizes = {};
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory() && !SKIP.includes(entry.name)) {
      const { files } = collect([full], { exts: ['.ts'], skip: SKIP });
      if (files.length > 0) sizes[entry.name] = files.reduce((sum, file) => sum + lines(file), 0);
    } else if (entry.isFile() && entry.name.endsWith('.ts')) sizes[entry.name] = lines(full);
  }
  return sizes;
}

/** Problems with the module budgets: { problems, count }. Nothing to check when the engine's source folder is absent. */
function checkModules() {
  const dir = join(root, CORE_SRC);
  if (!existsSync(dir)) return { problems: [], count: 0 };
  const file = join(root, BUDGETS_FILE);
  if (!existsSync(file)) return { problems: [`${BUDGETS_FILE}: missing, so no module has a budget`], count: 0 };
  let budgets;
  try {
    budgets = JSON.parse(readFileSync(file, 'utf8')).budgets;
  } catch {
    budgets = undefined;
  }
  if (budgets === null || typeof budgets !== 'object') return { problems: [`${BUDGETS_FILE}: not valid JSON with a "budgets" object`], count: 0 };
  const sizes = moduleSizes(dir);
  const problems = [];
  for (const [name, n] of Object.entries(sizes)) {
    const budget = budgets[name];
    if (!Number.isInteger(budget) || budget <= 0) problems.push(`${CORE_SRC}/${name}: ${n} lines and no budget in ${BUDGETS_FILE} (a new module needs a number and a reason)`);
    else if (n > budget) problems.push(`${CORE_SRC}/${name}: ${n} lines, over its budget of ${budget} (raising it needs a row in docs/decisions.md)`);
  }
  for (const name of Object.keys(budgets)) if (!(name in sizes)) problems.push(`${BUDGETS_FILE}: "${name}" is not a module of ${CORE_SRC} any more (delete the entry)`);
  return { problems, count: Object.keys(sizes).length };
}

function main() {
  const exts = ['.ts', '.js', '.mjs', '.cjs', '.css'];
  const found = collect([...SOURCE_DIRS, ...TEST_DIRS].map((d) => join(root, d)).filter((p) => existsSync(p)), { exts, skip: SKIP });
  if (found.files.length === 0) {
    console.error('FAIL no source or test file found, so nothing was measured (wrong --root?)');
    return 1;
  }
  const failures = [];
  const warnings = [];
  const seen = new Set();
  for (const file of found.files) {
    const name = rel(file);
    if (seen.has(name)) continue;
    seen.add(name);
    const n = lines(file);
    if (isTest(name)) {
      if (n > TEST_SOFT) warnings.push(`${name}: ${n} lines, over the ${TEST_SOFT} for a test file (split by behaviour group)`);
    } else if (n > SOURCE_HARD) failures.push(`${name}: ${n} lines, over the hard limit of ${SOURCE_HARD}`);
    else if (n > SOURCE_SOFT) warnings.push(`${name}: ${n} lines, over the soft limit of ${SOURCE_SOFT}`);
  }
  const modules = checkModules();
  failures.push(...modules.problems);
  for (const w of warnings) console.warn(`WARN ${w}`);
  for (const f of failures) console.error(`FAIL ${f}`);
  if (failures.length === 0) console.log(`ok   ${seen.size} file(s) measured: none over ${SOURCE_HARD} lines (${warnings.length} warning(s)); ${modules.count} module(s) within budget`);
  return failures.length === 0 ? 0 : 1;
}

process.exitCode = main();
