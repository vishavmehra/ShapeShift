#!/usr/bin/env node
// CI time budgets (gaps T-598, T-617; constraints SB-07; tools/ci-budgets.json holds the numbers).
//   node tools/ci-time.mjs --timeouts          every job's timeout-minutes in .github/workflows against the budgets. ci.yml and browsers.yml
//                                              jobs must be within ciTotalMin, build-attest.yml within buildSearchMin. A job above it must be
//                                              listed under "owed" with exactly its cap (the list only shrinks). Runs offline.
//   node tools/ci-time.mjs <run id|file.json> ...   MEASURE, after the first green push (release): the wall clock of the given runs together
//                                              (all started by one push: ci, browsers, build-attest) and the build job, against the budgets.
//                                              An id is read with `gh run view <id> --json conclusion,createdAt,updatedAt,jobs,url,workflowName`
//                                              (needs gh logged in); a .json file holds that same output (what tools/build-conformance.mjs
//                                              reads as .cache/conformance/ci.json). Refuses a run that did not conclude "success".
// Total = latest job end minus earliest job start over every job of every run given. Skipped jobs do not count.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const minutes = (ms) => Math.round((ms / 60000) * 10) / 10;

/** { 'ci.yml check': 15, ... } from the text of the workflow files ({ 'ci.yml': text }). Reads the `timeout-minutes:` of each job. */
export function jobCaps(files) {
  const caps = {};
  for (const [file, text] of Object.entries(files)) {
    let inJobs = false;
    let job = null;
    for (const line of text.split(/\r?\n/)) {
      if (/^jobs:\s*$/.test(line)) inJobs = true;
      else if (/^\S/.test(line)) inJobs = false;
      const id = inJobs ? /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(line) : null;
      if (id) job = id[1];
      const cap = job ? /^ {4}timeout-minutes:\s*(\d+)/.exec(line) : null;
      if (cap) caps[`${file} ${job}`] = Number(cap[1]);
    }
  }
  return caps;
}

/** Problems with the caps: a job over its budget that is not owed (or owed a different cap), an owed entry that is no longer needed. */
export function capProblems(caps, budgets) {
  const out = [];
  for (const [key, cap] of Object.entries(caps)) {
    const budget = key.startsWith('build-attest.yml ') ? budgets.buildSearchMin : /^(ci|browsers)\.yml /.test(key) ? budgets.ciTotalMin : null;
    if (budget === null || cap <= budget) continue;
    const owed = budgets.owed?.[key];
    if (owed === undefined) out.push(`${key}: timeout-minutes ${cap} is over the budget of ${budget} and not listed under "owed" in tools/ci-budgets.json`);
    else if (owed !== cap) out.push(`${key}: timeout-minutes ${cap} but "owed" says ${owed} (a cap may only shrink: change both)`);
  }
  for (const key of Object.keys(budgets.owed ?? {})) {
    const cap = caps[key];
    const budget = key.startsWith('build-attest.yml ') ? budgets.buildSearchMin : budgets.ciTotalMin;
    if (cap === undefined) out.push(`${key}: listed under "owed" but there is no such job`);
    else if (cap <= budget) out.push(`${key}: within the budget now (${cap} <= ${budget}), remove it from "owed"`);
  }
  return out;
}

/** The measurement of `runs` (parsed `gh run view --json` outputs): { totalMin, buildMin, problems }. */
export function measure(runs, budgets) {
  const problems = [];
  const stamp = (s) => (s && !s.startsWith('0001') ? Date.parse(s) : NaN);
  let first = Infinity;
  let last = -Infinity;
  let build = 0;
  for (const run of runs) {
    if (run.conclusion !== 'success') problems.push(`${run.workflowName ?? run.url ?? 'a run'}: concluded ${run.conclusion ?? 'unknown'}; measure a green run`);
    for (const job of run.jobs ?? []) {
      const [from, to] = [stamp(job.startedAt), stamp(job.completedAt)];
      if (job.conclusion === 'skipped' || Number.isNaN(from) || Number.isNaN(to)) continue;
      first = Math.min(first, from);
      last = Math.max(last, to);
      if (/build and attest/i.test(job.name)) build = Math.max(build, to - from);
    }
  }
  const total = last - first;
  if (!Number.isFinite(total)) return { totalMin: null, buildMin: null, problems: [...problems, 'no finished job in the runs given'] };
  if (minutes(total) > budgets.ciTotalMin) problems.push(`CI total ${minutes(total)} min is over the budget of ${budgets.ciTotalMin} min`);
  if (minutes(build) > budgets.buildSearchMin) problems.push(`build search ${minutes(build)} min is over the budget of ${budgets.buildSearchMin} min`);
  return { totalMin: minutes(total), buildMin: build ? minutes(build) : null, problems };
}

function main(argv) {
  const budgets = readJson(join(root, 'tools/ci-budgets.json'));
  let problems;
  if (argv.includes('--timeouts')) {
    const dir = join(root, '.github/workflows');
    const files = Object.fromEntries(readdirSync(dir).filter((f) => f.endsWith('.yml')).map((f) => [f, readFileSync(join(dir, f), 'utf8')]));
    const caps = jobCaps(files);
    problems = capProblems(caps, budgets);
    if (!problems.length) console.log(`ok   ${Object.keys(caps).length} job caps; ${Object.keys(budgets.owed).length} owed above the ${budgets.ciTotalMin} min budget (tools/ci-budgets.json)`);
  } else {
    if (!argv.length) return (console.error('usage: node tools/ci-time.mjs --timeouts | <run id|file.json> ...'), 2);
    const runs = argv.map((a) => {
      if (existsSync(a)) return readJson(a);
      const r = spawnSync('gh', ['run', 'view', a, '--json', 'conclusion,createdAt,updatedAt,jobs,url,workflowName'], { encoding: 'utf8' });
      if (r.status !== 0) throw new Error(`gh run view ${a} failed (is gh logged in?)`);
      return JSON.parse(r.stdout);
    });
    const m = measure(runs, budgets);
    problems = m.problems;
    if (m.totalMin !== null) console.log(`CI total ${m.totalMin} min (budget ${budgets.ciTotalMin}); build search ${m.buildMin ?? 'n/a'} min (budget ${budgets.buildSearchMin}, ${budgets.runners} runners)`);
  }
  for (const p of problems) console.error(`FAIL ${p}`);
  return problems.length ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2));
