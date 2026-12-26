#!/usr/bin/env node
// Builds the public evidence pages from measured data (docs/competition-rules.md §11B, submission.md §7A).
//
//   node tools/build-conformance.mjs          read the test reports in .cache/conformance/, update
//                                             sites/hotel/data/conformance.json, then write the pages
//   node tools/build-conformance.mjs --check  write nothing; exit 1 when the pages are not what the committed data
//                                             renders to, or the data's runtime pin is not tools/runtime-integrity.json
//   --locales=en,hi (or SS_PUBLIC_LOCALES=en,hi)   also write conformance.hi.html, accessibility.hi.html, licenses.hi.html and
//                                             privacy.hi.html from copy/public.hi.json. Off by default: turn it on only once the
//                                             engine shows Hindi (the ports agent's wiring), and change DEFAULT_LOCALES in
//                                             tools/lib/render-public.mjs then. With it on, the English pages stop saying
//                                             "Only English is available" and say the Hindi is a machine draft until the Hindi
//                                             tables name a reviewer.
//
// Reports (Playwright JSON, all optional; a section with no report keeps what the data file already says):
//   .cache/conformance/axe.json    npx playwright test tests/e2e/originals-axe.spec.ts --reporter=json
//   .cache/conformance/fault.json  npx playwright test -c tests/fault/playwright.config.ts --project=chromium --reporter=json
//   .cache/conformance/gate.json   npx playwright test tests/e2e/gate.spec.ts --reporter=json
//   .cache/conformance/ci.json     gh run view <run id> --json conclusion,createdAt,jobs,url   (optional: the CI run the page cites; without it the page names the jobs and says no run is recorded)
//   (set PLAYWRIGHT_JSON_OUTPUT_NAME=.cache/conformance/<name>.json to say where the reporter writes. A relative name is resolved
//   against the folder of the config file, so for the fault suite, whose config is in tests/fault/, give an absolute path.)
// Other inputs: tools/runtime-integrity.json (the pin, and a fresh run of check-runtime-integrity.mjs), the audit records in
// sites/hotel/attest/, tests/sr/__transcripts__/, sites/hotel/data/third-party.json (tools/third-party.mjs).
// Written for hotel and taxi: conformance.html, accessibility.html, licenses.html, privacy.html and data/conformance.json. No dependency.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_LOCALES, parseLocales, renderPublic, SITES } from './lib/render-public.mjs';
import { ciFacts, ciRun, regressionFacts, siteFacts } from './lib/site-facts.mjs';
import { MODES } from './lib/sections.mjs';
import { axeRulesByCriterion } from './lib/wcag-matrix.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const check = process.argv.includes('--check');
const at = (path) => join(root, path);
const readJson = (path) => JSON.parse(readFileSync(at(path), 'utf8'));
const DATA = 'sites/hotel/data/conformance.json';
const localesArg = process.argv.find((a) => a.startsWith('--locales='))?.slice('--locales='.length) ?? process.env.SS_PUBLIC_LOCALES;
const locales = localesArg ? parseLocales(localesArg) : DEFAULT_LOCALES;

// ---- reading Playwright JSON reports ------------------------------------------------------------------------------
/** One row per test: { file, describes, title, project, status: pass | fail | skipped }. */
function flatten(report) {
  const rows = [];
  const walk = (suite, describes) => {
    for (const spec of suite.specs ?? []) {
      for (const test of spec.tests ?? []) {
        const status = test.status === 'expected' ? 'pass' : test.status === 'skipped' ? 'skipped' : 'fail';
        rows.push({ file: spec.file ?? suite.file ?? '', describes, title: spec.title, project: String(test.projectName).replace(/^e2e-/, ''), status });
      }
    }
    for (const child of suite.suites ?? []) walk(child, child.file && child.file === child.title ? describes : [...describes, child.title]);
  };
  for (const top of report.suites ?? []) walk(top, []);
  return { rows, date: String(report.stats?.startTime ?? '').slice(0, 10) };
}
function report(name) {
  const path = `.cache/conformance/${name}.json`;
  return existsSync(at(path)) ? flatten(readJson(path)) : null;
}
const count = (rows, status) => rows.filter((r) => r.status === status).length;

function axeSection(rep) {
  const rows = rep.rows.filter((r) => /^originals-axe /.test(r.describes[0] ?? ''));
  const conditions = {};
  for (const r of rows) {
    const condition = r.describes[0].replace(/^\S+ /, '');
    const cell = ((conditions[condition] ??= {})[r.project] ??= { pass: 0, total: 0 });
    cell.total += 1;
    if (r.status === 'pass') cell.pass += 1;
  }
  const pages = new Set(rows.map((r) => r.title)).size;
  const version = readJson('node_modules/axe-core/package.json').version;
  return { run: rep.date, tool: `axe-core ${version}`, pages, conditions };
}
function faultSection(rep) {
  const byId = {};
  for (const r of rep.rows.filter((x) => x.project === 'chromium')) {
    // F-nn are the faults of the engine and its parts (flow.md, tests/fault/flow-*.spec.ts); FX-nn are faults of the site and the
    // network (tests/fault/fx*.spec.ts). A letter after the number (F-07a) is one case of the same fault.
    const id = /^(FX?-\d+)/.exec(r.title)?.[1];
    if (!id) continue;
    const cell = (byId[id] ??= { pass: 0, total: 0, skipped: 0 });
    // A test that did not run is not a pass, and it is not a failure either: it is counted apart.
    if (r.status === 'skipped') { cell.skipped += 1; continue; }
    cell.total += 1;
    if (r.status === 'pass') cell.pass += 1;
  }
  const clean = (v) => (v.skipped ? v : { pass: v.pass, total: v.total });
  return { run: rep.date, engine: 'chromium', faults: Object.fromEntries(Object.entries(byId).sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true })).map(([k, v]) => [k, clean(v)])) };
}
function modelSection(rep) {
  const rows = rep.rows.filter((r) => /zero \/llm\/\* requests/.test(r.title) && MODES.includes(r.describes[0] ?? ''));
  return { run: rep.date, rows: rows.map((r) => ({ mode: r.describes[0], engine: r.project, status: r.status })) };
}

// ---- the other inputs ---------------------------------------------------------------------------------------------
function runtimeSection() {
  const pin = readJson('tools/runtime-integrity.json');
  const run = spawnSync(process.execPath, [at('tools/check-runtime-integrity.mjs')], { encoding: 'utf8' });
  const m = /OK: (\d+) runtime dir\(s\), (\d+) file\(s\)/.exec(run.stdout);
  return {
    upstream: pin.upstream,
    commit: pin.commit,
    excluded: Object.keys(pin.excluded ?? {}),
    files: Object.entries(pin.files).sort(([a], [b]) => a.localeCompare(b)),
    check: { ok: run.status === 0 && m !== null, sites: Number(m?.[1] ?? 0), files: Number(m?.[2] ?? 0), run: new Date().toISOString().slice(0, 10) },
  };
}
function shapedSection() {
  if (!existsSync(at('sites/hotel/attest/build.json'))) return null;
  const build = readJson('sites/hotel/attest/build.json');
  const modes = {};
  for (const plan of build.plans) {
    for (const mode of new Set(plan.for.map((v) => v.split('@')[0]))) {
      const m = (modes[mode] ??= { screens: 0, violations: 0, incomplete: 0 });
      m.screens += 1;
      m.violations += plan.checks?.axe?.violations ?? 0;
      m.incomplete += plan.checks?.axe?.incomplete ?? 0;
    }
  }
  return { catalogVersion: build.catalogVersion, screens: build.plans.length, modes };
}
const attestSection = () => ({
  records: existsSync(at('sites/hotel/attest/records.json')) ? (readJson('sites/hotel/attest/records.json').records?.length ?? 1) : 0,
  publicKey: existsSync(at('sites/hotel/attest/public-key.json')),
});
const srSection = () => ({ transcripts: existsSync(at('tests/sr/__transcripts__')) ? readdirSync(at('tests/sr/__transcripts__')).filter((f) => !f.startsWith('.')).length : 0 });

async function collect() {
  const prev = existsSync(at(DATA)) ? readJson(DATA) : {};
  const axe = report('axe');
  const fault = report('fault');
  const gate = report('gate');
  return {
    v: 1,
    generated: new Date().toISOString().slice(0, 10),
    runtime: runtimeSection(),
    sites: await siteFacts(root),
    ci: { jobs: ciFacts(root), run: ciRun(root) ?? prev.ci?.run ?? null },
    regression: regressionFacts(root) ?? prev.regression ?? null,
    axe: axe ? axeSection(axe) : (prev.axe ?? null),
    shaped: shapedSection(),
    fault: fault ? faultSection(fault) : (prev.fault ?? null),
    model: gate ? modelSection(gate) : (prev.model ?? null),
    attestation: attestSection(),
    screenReader: srSection(),
    wcag: { rules: axeRulesByCriterion() },
  };
}

/** Both sites get the same four pages (a page may not link to another origin, so each site carries its own evidence), and the data file. */
async function render(d) {
  const out = await renderPublic(d, { root, locales });
  for (const site of SITES) out[`sites/${site}/${DATA.replace('sites/hotel/', '')}`] = `${JSON.stringify(d, null, 2)}\n`;
  return out;
}

// ---- main ---------------------------------------------------------------------------------------------------------
if (check) {
  const problems = [];
  const data = readJson(DATA);
  const pin = readJson('tools/runtime-integrity.json');
  if (data.runtime.commit !== pin.commit || JSON.stringify(data.runtime.files) !== JSON.stringify(Object.entries(pin.files).sort(([a], [b]) => a.localeCompare(b)))) {
    problems.push(`${DATA}: the runtime pin is not tools/runtime-integrity.json: run node tools/build-conformance.mjs`);
  }
  for (const [path, body] of Object.entries(await render(data))) {
    if (!existsSync(at(path)) || readFileSync(at(path), 'utf8') !== body) problems.push(`${path} is not what ${DATA} renders to: run node tools/build-conformance.mjs`);
  }
  for (const p of problems) console.error(`FAIL ${p}`);
  if (problems.length) process.exit(1);
  console.log('ok conformance pages match their data');
} else {
  const data = await collect();
  const files = await render(data);
  writeFileSync(at(DATA), `${JSON.stringify(data, null, 2)}\n`);
  for (const [path, body] of Object.entries(files)) writeFileSync(at(path), body);
  console.log(`wrote ${Object.keys(files).length} files (data and pages) (axe ${data.axe ? 'run ' + data.axe.run : 'none'}, fault ${data.fault ? 'run ' + data.fault.run : 'none'}, gate ${data.model ? 'run ' + data.model.run : 'none'})`);
}
