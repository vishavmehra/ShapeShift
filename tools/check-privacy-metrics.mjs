#!/usr/bin/env node
// The four privacy metrics of docs/privacy.md 10O as numbers, from the code and from real runs (gap T-464):
//   tag values                3   the family words in the preset table (PRESET_FAMILIES); every preset row names one of them
//   server-side stores        0   storage bindings in the wrangler files (H7's rules; only Durable Object counters are allowed)
//   third-party scripts       0   loads from another origin in our pages and in the engine's CSS (H5's rules)
//   privacy tests passing     100%  tests/e2e/privacy.spec.ts, read from the Playwright reports in .cache/conformance, per engine
// The first three are counted from the files, so they print a number and fail when it is not the target. The fourth is never worked out
// from the code: it is read from the reports a real run wrote (chromium-core, privacy-firefox, privacy-webkit; tools/final-pass.mjs). A missing
// report is "not run", a skipped (fixme) test or a flaky one is not a pass, and 100% is claimed only when all three engines ran and every test passed.
//   node tools/check-privacy-metrics.mjs [--root <repo folder>] [--require-tests]
//   --require-tests   exit 1 unless the fourth metric is 100% too (default: report it, fail on the first three only)
// The numbers printed are the evidence; privacy.md 10O is the target. A hit prints the file and the rule only (R13).
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { STORE_RULES, THIRD_PARTY, blankComments, pageFiles, wranglerFiles } from './check-hygiene-privacy.mjs';
import { findAll, stripComments } from './lib/static-scan.mjs';

export const TARGETS = { tagValues: 3, serverStores: 0, thirdPartyScripts: 0 }; // privacy.md 10O, the table
export const ENGINES = ['chromium', 'firefox', 'webkit'];
/** The report each engine's privacy run writes (tools/final-pass.mjs: root('chromium-core') holds privacy.spec.ts, firefox and webkit run it alone). */
export const REPORTS = { chromium: 'chromium-core.json', firefox: 'privacy-firefox.json', webkit: 'privacy-webkit.json' };
const PRIVACY_SPEC = /(^|[\\/])privacy\.spec\.ts$/;
const PROFILE_TYPES = join('packages', 'core', 'src', 'types', 'profile.ts');
const PRESETS = join('packages', 'core', 'src', 'steward', 'presets.ts');

const readText = (file) => readFileSync(file, 'utf8');

/** The words of `export const PRESET_FAMILIES = ['a', 'b'] as const;`, or null when the declaration is not there. */
export function familyWords(text) {
  const m = /export const PRESET_FAMILIES\s*=\s*\[([^\]]*)\]\s*as const/.exec(stripComments(text, 'x.ts'));
  return m ? [...(m[1] ?? '').matchAll(/['"]([^'"]+)['"]/g)].map((w) => w[1]) : null;
}

/** The family each preset row names (`f: 'lean'`). */
export const rowFamilies = (text) => [...stripComments(text, 'x.ts').matchAll(/\bf:\s*['"]([^'"]+)['"]/g)].map((m) => m[1]);

/** { words, problems }: the closed set of tag words and what is off about the preset table. */
export function tagValues(root) {
  const problems = [];
  const types = join(root, PROFILE_TYPES);
  const presets = join(root, PRESETS);
  if (!existsSync(types) || !existsSync(presets)) return { words: [], problems: [`${PROFILE_TYPES} or ${PRESETS} not found`] };
  const words = familyWords(readText(types));
  if (words === null) return { words: [], problems: [`${PROFILE_TYPES}: no PRESET_FAMILIES declaration, the pattern is out of date`] };
  const rows = rowFamilies(readText(presets));
  if (rows.length === 0) problems.push(`${PRESETS}: no preset row with a family found, the pattern is out of date`);
  for (const f of new Set(rows)) if (!words.includes(f)) problems.push(`${PRESETS}: a preset names family "${f}", which is not in PRESET_FAMILIES`);
  for (const w of words) if (!rows.includes(w)) problems.push(`${PRESETS}: no preset uses family "${w}"`);
  return { words, problems };
}

/** Hits of `rules` over `files`: { count, where: ['rel/path'] }. A file that cannot be read is a problem, not a zero. */
function countHits(root, files, rules, prepare) {
  let count = 0;
  const where = [];
  const problems = [];
  for (const file of files) {
    let text;
    try {
      text = prepare(readText(file), file);
    } catch (error) {
      problems.push(`${relative(root, file)}: cannot read (${error.code ?? error.message})`);
      continue;
    }
    const n = findAll(text, rules).length;
    if (n > 0) {
      count += n;
      where.push(`${relative(root, file).replaceAll('\\', '/')} (${n})`);
    }
  }
  return { count, where, problems };
}

/** Playwright JSON report to { pass, fail, skipped } over the tests of privacy.spec.ts, for the project (engine) of the report. */
export function privacyRows(report) {
  const out = { pass: 0, fail: 0, skipped: 0 };
  const walk = (suite) => {
    for (const spec of suite.specs ?? []) {
      if (!PRIVACY_SPEC.test(spec.file ?? suite.file ?? '')) continue;
      for (const test of spec.tests ?? []) {
        if (test.status === 'expected') out.pass += 1;
        else if (test.status === 'skipped') out.skipped += 1;
        else out.fail += 1; // unexpected, or flaky (it failed once): not a clean pass
      }
    }
    for (const child of suite.suites ?? []) walk({ ...child, file: child.file ?? suite.file });
  };
  for (const top of report.suites ?? []) walk(top);
  return out;
}

/** One entry per engine: { engine, state: 'not run' | 'ran', pass, fail, skipped }. */
export function privacyRuns(root, dir = join(root, '.cache', 'conformance')) {
  return ENGINES.map((engine) => {
    const file = join(dir, REPORTS[engine]);
    if (!existsSync(file)) return { engine, state: 'not run', pass: 0, fail: 0, skipped: 0 };
    try {
      const rows = privacyRows(JSON.parse(readText(file)));
      const total = rows.pass + rows.fail + rows.skipped;
      return total === 0 ? { engine, state: 'no privacy tests in the report', ...rows } : { engine, state: 'ran', ...rows };
    } catch {
      return { engine, state: 'report is not JSON', pass: 0, fail: 0, skipped: 0 };
    }
  });
}

/** True only when all three engines ran, at least one test each, and nothing failed or was skipped. */
export const allGreen = (runs) => runs.every((r) => r.state === 'ran' && r.fail === 0 && r.skipped === 0);

const describeRun = (r) => (r.state === 'ran' ? `${r.engine} ${r.pass} passed${r.fail ? `, ${r.fail} failed` : ''}${r.skipped ? `, ${r.skipped} skipped` : ''}` : `${r.engine} ${r.state}`);

export function measure(root) {
  const tag = tagValues(root);
  const pages = pageFiles(root);
  const scripts = countHits(root, pages.files, THIRD_PARTY, (text) => text);
  const stores = countHits(root, wranglerFiles(root), STORE_RULES, blankComments);
  const problems = [...tag.problems, ...pages.problems.filter((p) => !/no source files/.test(p)), ...scripts.problems, ...stores.problems];
  if (wranglerFiles(root).length === 0) problems.push('no wrangler file found under packages/proxy or deploy/pages, so the store count read nothing');
  return { tag, scripts, stores, runs: privacyRuns(root), pageCount: pages.files.length, problems };
}

function main(argv) {
  const i = argv.indexOf('--root');
  const root = resolve(i === -1 ? join(dirname(fileURLToPath(import.meta.url)), '..') : (argv[i + 1] ?? '.'));
  const requireTests = argv.includes('--require-tests');
  const m = measure(root);
  let failed = 0;
  const line = (ok, text) => {
    if (!ok) failed += 1;
    (ok ? console.log : console.error)(`${ok ? 'ok  ' : 'FAIL'} ${text}`);
  };
  for (const p of m.problems) line(false, p);
  line(m.tag.words.length === TARGETS.tagValues, `tag values: ${m.tag.words.length} (${m.tag.words.join(', ')}), target ${TARGETS.tagValues} (+ locale)`);
  line(m.stores.count === TARGETS.serverStores, `server-side stores of visitor data: ${m.stores.count}${m.stores.where.length ? ` in ${m.stores.where.join(', ')}` : ''}, target ${TARGETS.serverStores}`);
  line(m.scripts.count === TARGETS.thirdPartyScripts, `third-party loads on our pages: ${m.scripts.count} over ${m.pageCount} file(s)${m.scripts.where.length ? ` in ${m.scripts.where.join(', ')}` : ''}, target ${TARGETS.thirdPartyScripts}`);
  const green = allGreen(m.runs);
  const text = `privacy tests: ${m.runs.map(describeRun).join('; ')}${green ? ' (100%)' : ' (not 100%, nothing is claimed)'}`;
  if (requireTests) line(green, text);
  else console.log(`${green ? 'ok  ' : '--  '} ${text}`);
  return failed === 0 ? 0 : 1;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) process.exitCode = main(process.argv.slice(2));
