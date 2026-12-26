// tools/check-wcag-matrix.mjs and measuredCriteria / ratchetProblems in tools/lib/wcag-matrix.mjs (gap T-439): a criterion is
// met internally only with mapped tests that are all green in the recorded run; the ratchet fails on red or lost tests.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { measuredCriteria, ratchetProblems } from '../lib/wcag-matrix.mjs';

const script = join(dirname(fileURLToPath(import.meta.url)), '..', 'check-wcag-matrix.mjs');
const scratch = [];
afterEach(() => scratch.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));

const CRITERIA = [
  { sc: '1.1.1', level: 'A', title: 'a', methods: ['A'] },
  { sc: '1.4.10', level: 'AA', title: 'b', methods: ['A'] },
  { sc: '1.2.2', level: 'A', title: 'c', methods: ['M'], scope: 'video' },
  { sc: '1.2.4', level: 'AA', title: 'd', methods: [], na: 'no-live-media' },
  { sc: '2.4.7', level: 'AA', title: 'e', methods: ['M'] },
];
const cell = (pass, total) => ({ chromium: { pass, total } });
const data = (all = cell(3, 3), reflow = cell(3, 3)) => ({
  axe: { conditions: { light: all, '320px': reflow } },
  wcag: { rules: { '1.1.1': ['image-alt', 'object-alt'], '1.2.2': ['video-caption'] } },
});

describe('measuredCriteria', () => {
  it('is met with mapped tests that are all green', () => {
    const m = measuredCriteria(CRITERIA, data());
    expect(m['1.1.1']).toEqual({ tests: ['axe:image-alt', 'axe:object-alt'], red: [], met: true });
    expect(m['1.4.10']).toEqual({ tests: ['reflow-320px'], red: [], met: true });
  });
  it('is not met with no test, a scoped criterion, a not-applicable criterion', () => {
    const m = measuredCriteria(CRITERIA, data());
    expect(m['2.4.7']).toEqual({ tests: [], red: [], met: false });
    expect(m['1.2.2'].met).toBe(false);
    expect('1.2.4' in m).toBe(false);
  });
  it('names the red test and is not met when the recorded run has a failing cell', () => {
    const m = measuredCriteria(CRITERIA, data(cell(2, 3), cell(3, 3)));
    expect(m['1.1.1']).toMatchObject({ red: ['axe:image-alt', 'axe:object-alt'], met: false });
    expect(m['1.4.10'].met).toBe(true); // its own test (the reflow cells) is green, so a red axe cell does not fail it
  });
  it('a red 320 px cell fails 1.4.10, and the axe criteria too (it is one of the axe conditions)', () => {
    const m = measuredCriteria(CRITERIA, data(cell(3, 3), cell(1, 3)));
    expect(m['1.4.10']).toMatchObject({ red: ['reflow-320px'], met: false });
    expect(m['1.1.1'].met).toBe(false);
  });
  it('maps nothing when no run is recorded', () => {
    const m = measuredCriteria(CRITERIA, { wcag: { rules: { '1.1.1': ['image-alt'] } } });
    expect(Object.values(m).every((v) => !v.met && v.tests.length === 0)).toBe(true);
  });
});

describe('ratchetProblems', () => {
  const ok = measuredCriteria(CRITERIA, data());
  it('passes while every recorded criterion holds', () => expect(ratchetProblems({ met: ['1.1.1', '1.4.10'] }, ok)).toEqual([]));
  it('fails on a red mapped test', () => {
    const red = measuredCriteria(CRITERIA, data(cell(0, 3)));
    expect(ratchetProblems({ met: ['1.1.1'] }, red)).toEqual([expect.stringContaining('not green')]);
  });
  it('fails when a criterion loses all its tests', () => {
    const lost = measuredCriteria(CRITERIA, { ...data(), wcag: { rules: {} } });
    expect(ratchetProblems({ met: ['1.1.1'] }, lost)).toEqual([expect.stringContaining('lost all its mapped tests')]);
  });
  it('fails when a recorded criterion is gone from the criteria file', () => {
    expect(ratchetProblems({ met: ['9.9.9'] }, ok)).toEqual([expect.stringContaining('no longer a measurable criterion')]);
  });
});

describe('check-wcag-matrix.mjs', () => {
  function run(baseline, d, extra = []) {
    const dir = mkdtempSync(join(tmpdir(), 'ss-wcag-'));
    scratch.push(dir);
    const files = { data: d, criteria: { criteria: CRITERIA }, baseline };
    for (const [k, v] of Object.entries(files)) writeFileSync(join(dir, `${k}.json`), JSON.stringify(v));
    const r = spawnSync(process.execPath, [script, '--data', join(dir, 'data.json'), '--criteria', join(dir, 'criteria.json'), '--baseline', join(dir, 'baseline.json'), ...extra], { encoding: 'utf8' });
    return { status: r.status, out: r.stdout + r.stderr, baseline: join(dir, 'baseline.json') };
  }
  it('exits 0 when the ratchet holds', () => expect(run({ met: ['1.1.1'] }, data()).status).toBe(0));
  it('exits 1 and names the criterion when a mapped test goes red', () => {
    const r = run({ met: ['1.1.1'] }, data(cell(2, 3)));
    expect(r.status).toBe(1);
    expect(r.out).toContain('1.1.1');
  });
  it('--record adds met criteria and never removes one', async () => {
    const r = run({ met: ['2.4.7'] }, data(), ['--record']);
    expect(r.status).toBe(0);
    const { readFileSync } = await import('node:fs');
    expect(JSON.parse(readFileSync(r.baseline, 'utf8')).met).toEqual(['1.1.1', '1.4.10', '2.4.7']);
  });
});
