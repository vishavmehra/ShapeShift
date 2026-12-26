#!/usr/bin/env node
// The final test pass, once, in sequence, for a machine that is shared with other work (scratchpad/integration/b9/final-test-plan.txt).
// Profile `freeze` (default, a 60 minute budget; NEW-19):
//   a unit            vitest in each workspace + tools + sites (maxWorkers 4)
//   b static, lint    typecheck, eslint, static guards, hygiene, integrity, validators
//   c build           npm run sites:build, then the checks that need the built bundle
//   d chromium        gate, fault, then redteam + privacy + public pages
//   e firefox         gate + public pages
//   f webkit          gate
//   g optional        the rest of the Chromium e2e specs, perf, the virtual screen reader: each starts only if it fits in what is left of the budget
//   z close           SS_ENV=production npm run sites:build, then npm run check:production-build: the tree ends as a deployable production build (NEW-22)
// Profile `full`: every component suite in all three engines too (hours).
// One engine at a time, Playwright workers 2, below-normal priority. Every required step runs even if an earlier one failed.
// Results: .cache/conformance/*.json (what tools/build-conformance.mjs reads) and final-pass-summary.{json,txt} (failures by owner).
// Usage: node tools/final-pass.mjs [--dry] [--profile=freeze|full] [--budget-min=60] [--only=id,id] [--skip=id,id] [--from=id] [--engines=chromium,firefox,webkit]
import { spawn, spawnSync } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const OUT = join(ROOT, '.cache', 'conformance');
const LOGS = join(OUT, 'final-pass');
const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3)?.split(',');
const DRY = process.argv.includes('--dry');
const ENGINES = arg('engines') ?? ['chromium', 'firefox', 'webkit'];
const PROFILE = arg('profile')?.[0] ?? 'freeze';
const BUDGET_MIN = Number(arg('budget-min')?.[0] ?? '60');
const WORKERS = '2'; // Playwright workers: the user's other project runs beside this
const VITEST_WORKERS = '4';
const STEP_TIMEOUT_MS = 40 * 60_000;
const PORTS = { SS_E2E_PORT_BASE: process.env.SS_E2E_PORT_BASE ?? '10740', SS_FAULT_PORT: process.env.SS_FAULT_PORT ?? '10740', SS_PERF_PORT: process.env.SS_PERF_PORT ?? '10840' };

/** Suggested owner of a failing file (first match wins). `main` reassigns: this only saves the first look. */
const OWNERS = [
  [/tests[\\/](fault|redteam|perf)[\\/]|e2e[\\/](gate|states|privacy|settings|sequences|perf-marks|no-silent)|support[\\/](gate|armed|sequences)/, 'B9'],
  [/regression[\\/]|gate-journey/, 'B7'],
  [/e2e[\\/](steward|taxi|interop|partner|spec6)|support[\\/]taxi|sites[\\/](steward|taxi)/, 'B3'],
  [/e2e[\\/](focus|flow|dom-order|hold-watch|seams|sentinel|zoom)/, 'B18'],
  [/concierge|packages[\\/]proxy|tests[\\/]evals/, 'B2'],
  [/input[\\/]|voice|head|speech|dialog|catalog[\\/]ss-dialog/, 'B4'],
  [/audit|sandbox|dom-sandbox|perf[\\/]audit/, 'B5'],
  [/a11y-semantics|tests[\\/]sr|i18n|hindi/, 'B13'],
  [/tools[\\/]|check-|hygiene|prod-smoke|deploy|\.github|conformance/, 'B10/B16'],
  [/onboarding|packages[\\/]core[\\/]test[\\/](flow|compile|shell|ports|migrate)|sites[\\/]hotel/, 'B14/ports'],
];
const ownerOf = (file) => OWNERS.find(([re]) => re.test(file))?.[1] ?? 'main';

const out = (name) => join(OUT, name);
/** A Playwright run for one config and project; its JSON report goes to `json` (an absolute path: the same on every config). */
const pw = (config, project, json, { workers = WORKERS, files = [] } = {}) => ({
  // `workers: null` keeps the config's own count (perf times things; head and voice share one stand-in camera and recogniser).
  cmd: ['npx', 'playwright', 'test', ...(config ? ['-c', config] : []), ...(project ? [`--project=${project}`] : []), ...(workers === null ? [] : [`--workers=${workers}`]), '--reporter=json', ...files],
  json, kind: 'playwright', env: { PLAYWRIGHT_JSON_OUTPUT_NAME: out(json) },
});
const npm = (script, extra = {}) => ({ cmd: ['npm', 'run', script], kind: 'plain', ...extra });

const steps = [];
const add = (phase, id, title, run) => steps.push({ phase, id, title, ...run });

// a. unit
const workspaces = readdirSync(join(ROOT, 'packages')).filter((d) => existsSync(join(ROOT, 'packages', d, 'package.json')) && /vitest/.test(readFileSync(join(ROOT, 'packages', d, 'package.json'), 'utf8')));
for (const w of workspaces) {
  add('a-unit', `unit-${w}`, `vitest packages/${w}`, {
    cmd: ['npx', 'vitest', 'run', '--passWithNoTests', `--maxWorkers=${w === 'cli' ? '2' : VITEST_WORKERS}`, '--reporter=json', `--outputFile=${out(`unit-${w}.json`)}`], // cli: its browser audit hits AUDIT_TIMEOUT_MS under load
    cwd: join(ROOT, 'packages', w), json: `unit-${w}.json`, kind: 'vitest',
  });
}
add('a-unit', 'unit-tools', 'vitest tools/test', { cmd: ['npx', 'vitest', 'run', '--passWithNoTests', '--testTimeout=120000', `--maxWorkers=${VITEST_WORKERS}`, '--reporter=json', `--outputFile=${out('unit-tools.json')}`, 'tools/test'], json: 'unit-tools.json', kind: 'vitest' });
add('a-unit', 'unit-sites', 'node --test sites/*/test', npm('test:sites'));
// b. static and lint
for (const s of ['typecheck', 'lint', 'check:static', 'check:hygiene', 'check:test-literals', 'check:perf-wording', 'check:filesize', 'integrity', 'validators:check']) add('b-static', s, `npm run ${s}`, npm(s));
// c. build and the checks on the bundle it makes
// SS_ENV is pinned: a shell that already exports production would build the bundle the fault suite cannot use. SS_DEBUG=1 puts the ?ss_debug panel into
// this test build (__SS_DEBUG__, env.template.md 10A: local has the panel); it opens only for a URL that asks, and the closing build below leaves it out.
add('c-build', 'sites-build', 'npm run sites:build', npm('sites:build', { env: { SS_ENV: 'local', SS_DEBUG: '1' } }));
for (const s of ['check:static:dist', 'check:no-eval']) add('c-build', s, `npm run ${s}`, npm(s));

// d, e, f. one engine at a time. Component suites take --project=<engine> and write one JSON each.
const COMPONENT = [
  ['catalog', 'packages/core/test/catalog'], ['audit', 'packages/core/test/audit'], ['input', 'packages/core/test/input'], ['render', 'packages/core/test/compile'],
  ['one-step', 'tests/one-step'], ['a11y-semantics', 'tests/a11y-semantics'], ['i18n', 'tests/i18n'], ['concierge', 'tests/concierge'],
  ['onboarding', 'tests/onboarding'], ['speech', 'tests/speech'],
];
const CHROMIUM_ONLY = [['regression', 'tests/regression'], ['head', 'tests/head'], ['voice', 'tests/voice']]; // stand-in camera and recogniser, or one engine by design
const PHASE = { chromium: 'd-chromium', firefox: 'e-firefox', webkit: 'f-webkit' };
const e2eRest = readdirSync(join(ROOT, 'tests', 'e2e')).filter((f) => f.endsWith('.spec.ts') && !/^(gate|privacy|public-pages)\.spec\.ts$/.test(f)).map((f) => `tests/e2e/${f}`);
const optional = (run, estMin) => ({ ...run, optional: true, estMin });

if (PROFILE === 'full') {
  for (const engine of ENGINES) {
    const phase = PHASE[engine];
    add(phase, `e2e-${engine}`, `root e2e and redteam, ${engine}`, pw(null, `e2e-${engine}`, `e2e-${engine}.json`));
    if (engine === 'chromium') add(phase, 'fault', 'fault suite, chromium', pw('tests/fault/playwright.config.ts', 'chromium', 'fault.json'));
    const set = engine === 'chromium' ? [...COMPONENT, ...CHROMIUM_ONLY] : COMPONENT;
    for (const [name, dir] of set) add(phase, `${name}-${engine}`, `${name}, ${engine}`, pw(`${dir}/playwright.config.ts`, engine, `component-${name}-${engine}.json`, { workers: ['head', 'voice'].includes(name) ? null : WORKERS }));
  }
} else {
  // The freeze order: the gate first in each engine, so the answer that matters most is known soonest.
  const root = (engine, id, title, files, json) => add(PHASE[engine], id, title, pw(null, `e2e-${engine}`, json, { files }));
  root('chromium', 'gate-chromium', 'gate, chromium', ['tests/e2e/gate.spec.ts'], 'gate-chromium.json');
  add('d-chromium', 'fault', 'fault suite, chromium', pw('tests/fault/playwright.config.ts', 'chromium', 'fault.json'));
  root('chromium', 'chromium-core', 'redteam, privacy, public pages, chromium', ['tests/redteam', 'tests/e2e/privacy.spec.ts', 'tests/e2e/public-pages.spec.ts'], 'chromium-core.json');
  if (ENGINES.includes('firefox')) root('firefox', 'gate-firefox', 'gate and public pages, firefox', ['tests/e2e/gate.spec.ts', 'tests/e2e/public-pages.spec.ts'], 'gate-firefox.json');
  if (ENGINES.includes('webkit')) root('webkit', 'gate-webkit', 'gate, webkit', ['tests/e2e/gate.spec.ts'], 'gate-webkit.json');
  // "Privacy tests 100%" (T-464) means in every engine: the same spec as chromium-core, last in each engine, skipped when the budget is short.
  if (ENGINES.includes('firefox')) add('e-firefox', 'privacy-firefox', 'privacy, firefox', optional(pw(null, 'e2e-firefox', 'privacy-firefox.json', { files: ['tests/e2e/privacy.spec.ts'] }), 6));
  if (ENGINES.includes('webkit')) add('f-webkit', 'privacy-webkit', 'privacy, webkit', optional(pw(null, 'e2e-webkit', 'privacy-webkit.json', { files: ['tests/e2e/privacy.spec.ts'] }), 6));
  add('g-optional', 'e2e-chromium-rest', 'the other e2e specs, chromium', optional(pw(null, 'e2e-chromium', 'e2e-chromium-rest.json', { files: e2eRest }), 20));
}
// g. last: perf (its own results file perf.json is written by the specs; the run report goes elsewhere) and the virtual screen reader
const last = (run, estMin) => (PROFILE === 'full' ? run : optional(run, estMin));
add('g-last', 'perf', 'perf suite, chromium', last(pw('tests/perf/playwright.config.ts', 'chromium', 'perf-run.json', { workers: null }), 12));
add('g-last', 'sr-virtual', 'screen reader (virtual)', last(pw('tests/sr/playwright.sr.config.ts', 'virtual', 'sr-virtual.json'), 5));
// The pre-freeze checklist (T-399) reads what the steps above left; it prints, it does not fail the pass (a row that needs a person cannot).
add('g-last', 'pre-freeze', 'pre-freeze checklist (performance.md 9P)', npm('pre-freeze'));
if (process.platform === 'darwin') add('g-last', 'sr-voiceover', 'screen reader (VoiceOver)', last(pw('tests/sr/playwright.sr.config.ts', 'voiceover', 'sr-voiceover.json'), 10));
// z. closing (NEW-22): the browser suites above ran on a local build (?ss_fault allowed). Rebuild with SS_ENV=production last, so the tree
// is ready to deploy and no deploy can carry a faults-on bundle, then prove the record says so (deploy/stage.mjs refuses anything else).
add('z-close', 'sites-build-production', 'SS_ENV=production npm run sites:build', npm('sites:build', { env: { SS_ENV: 'production', SS_DEBUG: '' } })); // an exported SS_DEBUG is cleared, not refused
add('z-close', 'check:production-build', 'npm run check:production-build', npm('check:production-build'));

// ---- running ----------------------------------------------------------------------------------------------------------------------------
function killTree(pid) {
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(pid), '/T', '/F']);
  else try { process.kill(-pid, 'SIGKILL'); } catch { /* already gone */ }
}

function run(step) {
  return new Promise((done) => {
    const started = Date.now();
    const fd = openSync(join(LOGS, `${step.id.replace(/[^a-z0-9-]/gi, '_')}.log`), 'w');
    const quote = (a) => (/\s/.test(a) ? `"${a}"` : a); // shell: true splits a path with a space ("AI ML") unless it is quoted
    const child = spawn(step.cmd[0], step.cmd.slice(1).map(quote), { cwd: step.cwd ?? ROOT, env: { ...process.env, ...PORTS, ...step.env }, shell: true, stdio: ['ignore', fd, fd], detached: process.platform !== 'win32' });
    try { os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* not allowed here: it runs at normal priority */ }
    let finished = false;
    const finish = (code) => { if (finished) return; finished = true; clearTimeout(timer); closeSync(fd); done({ code, ms: Date.now() - started }); };
    const timer = setTimeout(() => (killTree(child.pid), finish(124)), STEP_TIMEOUT_MS);
    child.on('close', (code, signal) => finish(code ?? (signal ? 124 : 1)));
    child.on('error', () => finish(127));
  });
}

const readJson = (name) => { try { return JSON.parse(readFileSync(out(name), 'utf8')); } catch { return null; } };

/** Counts and failing tests from a report. Titles never carry typed values (R6), only test names and files. */
function digest(step) {
  const report = step.json ? readJson(step.json) : null;
  if (report === null) return { counts: null, failures: [] };
  const failures = [];
  if (step.kind === 'vitest') {
    for (const file of report.testResults ?? []) for (const t of file.assertionResults ?? []) if (t.status === 'failed') failures.push({ file: String(file.name).replace(ROOT, '').replace(/^[\\/]/, ''), title: t.fullName, project: '' });
    return { counts: { passed: report.numPassedTests, failed: report.numFailedTests, skipped: (report.numPendingTests ?? 0) + (report.numTodoTests ?? 0) }, failures };
  }
  const walk = (suite) => {
    for (const spec of suite.specs ?? []) for (const t of spec.tests ?? []) if (t.status === 'unexpected') failures.push({ file: spec.file, title: spec.title, project: t.projectName });
    for (const child of suite.suites ?? []) walk(child);
  };
  for (const s of report.suites ?? []) walk(s);
  const st = report.stats ?? {};
  return { counts: { passed: st.expected, failed: st.unexpected, skipped: st.skipped, flaky: st.flaky }, failures };
}

/** gate.json for tools/build-conformance.mjs: the gate spec's suites from the three engines' root reports, one report. */
function writeGateReport() {
  const suites = [];
  const stats = { expected: 0, unexpected: 0, skipped: 0, flaky: 0 };
  for (const engine of ['chromium', 'firefox', 'webkit']) {
    const report = readJson(`gate-${engine}.json`) ?? readJson(`e2e-${engine}.json`);
    for (const s of report?.suites ?? []) if (/gate\.spec\.ts$/.test(s.file ?? s.title)) {
      suites.push(s);
      (function count(x) { for (const sp of x.specs ?? []) for (const t of sp.tests ?? []) { const k = { expected: 'expected', unexpected: 'unexpected', skipped: 'skipped' }[t.status] ?? 'flaky'; stats[k] += 1; } for (const c of x.suites ?? []) count(c); })(s);
    }
  }
  if (suites.length > 0) writeFileSync(out('gate.json'), JSON.stringify({ config: {}, suites, stats, metadata: { note: 'gate.spec.ts cut from the root e2e reports of tools/final-pass.mjs' } }));
}

function summarise(results) {
  const byOwner = {};
  for (const r of results) for (const f of r.failures) (byOwner[ownerOf(f.file)] ??= []).push({ step: r.id, ...f });
  const stepFailsWithoutTests = results.filter((r) => r.code !== 0 && r.failures.length === 0);
  const lines = [`FINAL PASS (${PROFILE}) ${new Date().toISOString()}  steps ${results.length}  failed steps ${results.filter((r) => r.code !== 0).length}  skipped ${results.filter((r) => r.skipped).length}`, ''];
  for (const r of results) lines.push(`${r.skipped ? 'skip' : r.code === 0 ? 'ok  ' : 'FAIL'} ${r.id.padEnd(26)} ${String(Math.round(r.ms / 1000)).padStart(5)} s  ${r.skipped ?? (r.counts ? `${r.counts.passed} passed, ${r.counts.failed} failed, ${r.counts.skipped} skipped` : 'no report')}`);
  lines.push('', 'FAILURES BY SUGGESTED OWNER (main reassigns)');
  for (const [owner, list] of Object.entries(byOwner).sort()) {
    lines.push(`${owner}  (${list.length})`);
    for (const f of list.slice(0, 40)) lines.push(`  [${f.step}${f.project ? ` / ${f.project}` : ''}] ${f.file} :: ${String(f.title).slice(0, 110)}`);
    if (list.length > 40) lines.push(`  ... ${list.length - 40} more in final-pass-summary.json`);
  }
  if (stepFailsWithoutTests.length > 0) {
    lines.push('', 'STEPS THAT FAILED WITHOUT A TEST FAILURE (build, lint, typecheck, a crash, a timeout): read the log');
    for (const r of stepFailsWithoutTests) lines.push(`  ${r.id}  exit ${r.code}  ${join('.cache', 'conformance', 'final-pass', `${r.id.replace(/[^a-z0-9-]/gi, '_')}.log`)}`);
  }
  writeFileSync(out('final-pass-summary.json'), JSON.stringify({ at: new Date().toISOString(), results, byOwner }, null, 2));
  writeFileSync(out('final-pass-summary.txt'), `${lines.join('\n')}\n`);
  return lines.join('\n');
}

const only = arg('only');
const skip = arg('skip') ?? [];
const from = arg('from')?.[0];
let chosen = steps.filter((s) => (only ? only.includes(s.id) : !skip.includes(s.id)));
if (from) chosen = chosen.slice(Math.max(0, chosen.findIndex((s) => s.id === from)));

if (DRY) {
  for (const s of chosen) console.log(`${s.phase.padEnd(10)} ${s.id.padEnd(26)} ${s.cmd.join(' ')}`);
  process.exit(0);
}
mkdirSync(LOGS, { recursive: true });
try { os.setPriority(0, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* keep the normal priority */ }
const results = [];
// A rerun of a few steps (--only, --from) keeps the earlier steps' results in the summary.
const prior = only || from ? (readJson('final-pass-summary.json')?.results ?? []) : [];
const merged = (rs) => [...prior.filter((p) => !rs.some((r) => r.id === p.id)), ...rs];
const t0 = Date.now();
for (const step of chosen) {
  const usedMin = (Date.now() - t0) / 60_000;
  if (step.optional && usedMin + step.estMin > BUDGET_MIN) { // an optional step starts only if it fits in what is left
    const why = `budget: ${Math.round(usedMin)} of ${BUDGET_MIN} min used, this needs about ${step.estMin}`;
    console.log(`[${new Date().toLocaleTimeString()}] ${step.phase} ${step.id} skipped (${why})`);
    results.push({ id: step.id, phase: step.phase, code: 0, ms: 0, counts: null, failures: [], skipped: why });
    continue;
  }
  console.log(`[${new Date().toLocaleTimeString()}] ${step.phase} ${step.id}`);
  const { code, ms } = await run(step);
  const { counts, failures } = digest(step);
  results.push({ id: step.id, phase: step.phase, code, ms, counts, failures });
  console.log(`   ${code === 0 ? 'ok' : `FAILED (exit ${code})`}  ${Math.round(ms / 1000)} s  ${counts ? `${counts.passed} passed, ${counts.failed} failed` : ''}`);
  if (/^(e2e|gate)-/.test(step.id)) writeGateReport(); // after each engine, so a stopped pass still leaves what it has
  summarise(merged(results)); // after every step: a pass that is stopped leaves what it has
}
console.log(`\n${summarise(merged(results))}`);
process.exit(results.some((r) => r.code !== 0) ? 1 : 0);
