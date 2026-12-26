// tools/ci-time.mjs (gaps T-598, T-617): job caps against the CI budgets, and the measurement of a green push from `gh run view --json`.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { capProblems, jobCaps, measure } from '../ci-time.mjs';

const script = join(dirname(fileURLToPath(import.meta.url)), '..', 'ci-time.mjs');
const BUDGETS = { ciTotalMin: 25, buildSearchMin: 20, runners: 2, owed: { 'browsers.yml slow': 40 } };

const yml = (jobs) => `name: x\non:\n  push:\njobs:\n${jobs.map(([id, cap]) => `  ${id}:\n    name: ${id} (Node 22)\n    runs-on: ubuntu-latest\n    timeout-minutes: ${cap} # why\n    steps:\n      - run: echo\n`).join('')}env:\n  timeout-minutes: 99\n`;

describe('jobCaps', () => {
  it('reads each job of each file, ignores a trailing comment, CRLF and keys outside jobs:', () => {
    const caps = jobCaps({ 'ci.yml': yml([['check', 15], ['e2e', 25]]).replace(/\n/g, '\r\n'), 'browsers.yml': yml([['slow', 40]]) });
    expect(caps).toEqual({ 'ci.yml check': 15, 'ci.yml e2e': 25, 'browsers.yml slow': 40 });
  });
});

describe('capProblems', () => {
  it('passes within budget, and a listed overrun with exactly its cap', () => {
    expect(capProblems({ 'ci.yml check': 25, 'browsers.yml slow': 40, 'build-attest.yml attest': 20, 'nightly.yml perf': 90 }, BUDGETS)).toEqual([]);
  });
  it('fails an unlisted overrun, a grown cap, a build-attest cap over the search budget', () => {
    const out = capProblems({ 'ci.yml e2e': 30, 'browsers.yml slow': 45, 'build-attest.yml attest': 30 }, BUDGETS);
    expect(out).toEqual([
      expect.stringContaining('ci.yml e2e: timeout-minutes 30 is over the budget of 25 and not listed'),
      expect.stringContaining('browsers.yml slow: timeout-minutes 45 but "owed" says 40'),
      expect.stringContaining('build-attest.yml attest: timeout-minutes 30 is over the budget of 20'),
    ]);
  });
  it('fails an owed entry that is no longer needed or whose job is gone', () => {
    expect(capProblems({ 'browsers.yml slow': 25 }, BUDGETS)).toEqual([expect.stringContaining('remove it from "owed"')]);
    expect(capProblems({}, BUDGETS)).toEqual([expect.stringContaining('no such job')]);
  });
});

describe('measure', () => {
  const at = (min) => new Date(Date.UTC(2027, 0, 9, 12, min)).toISOString();
  const job = (name, from, to, conclusion = 'success') => ({ name, conclusion, startedAt: at(from), completedAt: at(to) });
  const run = (jobs, conclusion = 'success') => ({ conclusion, workflowName: 'ci', jobs });

  it('is the wall clock over every job of every run, and the build job alone', () => {
    const m = measure([run([job('check', 0, 9), job('e2e', 0, 14)]), run([job('components', 1, 22)]), run([job('build and attest (Node 22)', 2, 8)])], BUDGETS);
    expect(m).toEqual({ totalMin: 22, buildMin: 6, problems: [] });
  });
  it('names a total over the budget and a build search over its budget', () => {
    const m = measure([run([job('build and attest (Node 22)', 0, 21), job('components', 0, 27)])], BUDGETS);
    expect(m.problems).toEqual([expect.stringContaining('CI total 27 min is over the budget of 25'), expect.stringContaining('build search 21 min is over the budget of 20')]);
  });
  it('ignores skipped jobs and refuses a run that did not succeed', () => {
    const skipped = { name: 'x', conclusion: 'skipped', startedAt: '0001-01-01T00:00:00Z', completedAt: '0001-01-01T00:00:00Z' };
    expect(measure([run([job('check', 0, 5), skipped])], BUDGETS).totalMin).toBe(5);
    expect(measure([run([job('check', 0, 5)], 'failure')], BUDGETS).problems).toEqual([expect.stringContaining('concluded failure')]);
    expect(measure([run([skipped])], BUDGETS).problems).toEqual(['no finished job in the runs given']);
  });
});

describe('the script', () => {
  it('--timeouts passes on the committed workflows', () => {
    const r = spawnSync(process.execPath, [script, '--timeouts'], { encoding: 'utf8' });
    expect({ status: r.status, out: r.stdout + r.stderr }).toMatchObject({ status: 0 });
  });
  it('measures a run file and exits 1 over budget, 2 with no argument', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ss-ci-'));
    try {
      const file = join(dir, 'run.json');
      const j = (n, a, b) => ({ name: n, conclusion: 'success', startedAt: new Date(Date.UTC(2027, 0, 9, 12, a)).toISOString(), completedAt: new Date(Date.UTC(2027, 0, 9, 12, b)).toISOString() });
      writeFileSync(file, JSON.stringify({ conclusion: 'success', jobs: [j('check', 0, 10)] }));
      expect(spawnSync(process.execPath, [script, file], { encoding: 'utf8' })).toMatchObject({ status: 0, stdout: expect.stringContaining('CI total 10 min') });
      writeFileSync(file, JSON.stringify({ conclusion: 'success', jobs: [j('check', 0, 40)] }));
      expect(spawnSync(process.execPath, [script, file], { encoding: 'utf8' }).status).toBe(1);
      expect(spawnSync(process.execPath, [script], { encoding: 'utf8' }).status).toBe(2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
