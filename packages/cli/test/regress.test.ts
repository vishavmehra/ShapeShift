// `shapeshift regress`: the sweep of the regression agents, its file, and its section of the owner report.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { summarise } from '../src/agents/report';
import type { RegressionReport } from '../src/agents/report';
import { buildSite } from '../src/build';
import { run } from '../src/cli';
import { jsonText, writeJson } from '../src/files';
import { isRegressionReport } from '../src/regression-file';
import { AGENTS } from '../src/search/config';
import { loadSite } from '../src/site-files';
import { HOTEL, captureIo, cleanTempSites, tempSite } from './helpers';

vi.setConfig({ testTimeout: 300_000 });
afterAll(cleanTempSites);

const cli = async (args: string[]): Promise<{ code: number; out: string; err: string }> => {
  const io = captureIo();
  const code = await run(args, {}, io, process.cwd());
  return { code, out: io.outText(), err: io.errText() };
};
const file = (dir: string): string => join(dir, 'attest', 'regression.json');

// The sweep is the slow part (the head agent runs core's pipeline frame by frame, and `regress` repeats the build's own
// search), so the file runs two searches in all: the build's, whose rows are summarised here, and the command's. They
// are two runs of one seeded search, so they must give the same bytes.
let built: string;
let fromCommand: string;
let dirA: string;
beforeAll(async () => {
  dirA = tempSite();
  const outcome = await buildSite(await loadSite(HOTEL), undefined, { search: { seed: 3, evalsPerStep: 500 } });
  if (!outcome.ok) throw new Error('hotel must build');
  writeJson(join(dirA, 'attest', 'build.json'), outcome.set);
  built = jsonText(summarise(outcome.regression, { seed: 3, evalsPerStep: 500 }));
  expect((await cli(['regress', dirA, '--evals', '500'])).code).toBe(0); // the seed comes from build.json
  fromCommand = readFileSync(file(dirA), 'utf8');
}, 900_000);

describe('regress', () => {
  it('writes a deterministic report: four agents, every sweep point, the not-human key, finite numbers', () => {
    const text = built;
    const report = JSON.parse(text) as RegressionReport;
    expect(isRegressionReport(report)).toBe(true);
    expect(report).toMatchObject({ v: 1, seed: 3, evalsPerStep: 500, note: 'not-human-outcomes' });
    expect(report.trials).toBe(AGENTS.trials);
    expect(report.agents.map((a) => [a.agent, a.points.length])).toEqual([['pointer', 5], ['head', 5], ['memory', 4], ['reader', 1]]);
    expect(report.agents.find((a) => a.agent === 'pointer')?.points.map((p) => p.param)).toEqual([4, 9, 14, 19, 24]);
    expect(report.agents.find((a) => a.agent === 'head')?.points.map((p) => p.param)).toEqual([4, 9, 14, 19, 24]);
    expect(report.agents.find((a) => a.agent === 'memory')?.points.map((p) => p.param)).toEqual([2, 3, 4, 5]);
    for (const a of report.agents) {
      for (const pt of a.points) {
        for (const v of [...Object.values(pt.completion), ...Object.values(pt.effort), ...Object.values(pt.ratio)]) expect(Number.isFinite(v)).toBe(true);
        for (const v of Object.values(pt.completion)) expect(v >= 0 && v <= 1).toBe(true);
      }
    }
    // NEW-8: the typical page's 20 px is a placeholder, so no number against it is in the file
    expect(AGENTS.baselines.typicalSourced).toBe(false);
    expect(text).not.toContain('typical');
    // no clock, no path, no person in the file
    expect(text).not.toMatch(/took|[A-Z]:[\\/]|ss-cli/);
  });

  it('the build and the command, two runs of the same seeded search, give the same bytes', () => {
    expect(fromCommand).toBe(built);
  });

  it('the agents fail a bad seed or evals like build does (exit 1), and write nothing', async () => {
    const dir = tempSite();
    expect((await cli(['regress', dir, '--seed', 'x'])).code).toBe(1);
    expect((await cli(['regress', dir, '--evals', '10'])).code).toBe(1);
    expect(existsSync(file(dir))).toBe(false);
  });
});

describe('the report shows the sweep, and always says it is not about people', () => {
  it('without a sweep it says how to run one; with one it shows a table per agent and the note first', async () => {
    const dir = tempSite();
    const site = await buildSite(await loadSite(HOTEL));
    if (!site.ok) throw new Error('hotel must build');
    writeJson(join(dir, 'attest', 'build.json'), site.set);
    expect((await cli(['report', dir])).code).toBe(0);
    const before = readFileSync(join(dir, 'attest', 'report', 'index.html'), 'utf8');
    expect(before).toContain('These are not human outcomes');
    expect(before).toContain('shapeshift regress');
    expect(before).not.toContain('cap-regression-pointer');
    writeFileSync(file(dir), built);
    expect((await cli(['report', dir])).code).toBe(0);
    const after = readFileSync(join(dir, 'attest', 'report', 'index.html'), 'utf8');
    for (const agent of ['pointer', 'head', 'memory', 'reader']) expect(after).toContain(`cap-regression-${agent}`);
    expect(after.indexOf('These are not human outcomes')).toBeLessThan(after.indexOf('cap-regression-pointer'));
    expect(after).toContain('4 px noise');
    expect(after).toContain('2 facts held');
    // NEW-8: no ratio against the typical page, no column for it
    expect(after).not.toMatch(/typical/i);
    expect(after).toContain('only baseline');
    expect(after).not.toMatch(/\bcompliant\b|\bcertified\b/i);
  });

  it('a regression.json this CLI did not write is refused (exit 1), not half used', async () => {
    const dir = tempSite();
    const site = await buildSite(await loadSite(HOTEL));
    if (!site.ok) throw new Error('hotel must build');
    writeJson(join(dir, 'attest', 'build.json'), site.set);
    writeFileSync(file(dir), '{"v":1,"note":"people-love-it"}');
    expect((await cli(['report', dir])).code).toBe(1);
  });

  it('NEW-8: a file from before the guard (it carries a typical-page number) is refused, so the report never quotes it', async () => {
    const dir = tempSite();
    const site = await buildSite(await loadSite(HOTEL));
    if (!site.ok) throw new Error('hotel must build');
    writeJson(join(dir, 'attest', 'build.json'), site.set);
    const point = { param: 4, completion: { shaped: 1, solver: 1, aa: 1 }, effort: { shaped: 1, solver: 1, aa: 1 }, ratio: { aa: 1, solver: 1 } };
    const good = { v: 1, seed: 1, evalsPerStep: 500, trials: AGENTS.trials, note: 'not-human-outcomes', niches: 1, agents: [{ agent: 'pointer', unit: 'ms', points: [point] }] };
    expect(isRegressionReport(good)).toBe(true);
    const stale = { ...good, agents: [{ agent: 'pointer', unit: 'ms', points: [{ ...point, ratio: { ...point.ratio, typical: 1.2 } }] }] };
    expect(isRegressionReport(stale)).toBe(false);
    writeFileSync(file(dir), JSON.stringify(stale));
    const r = await cli(['report', dir]);
    expect(r.code).toBe(1);
    expect(existsSync(join(dir, 'attest', 'report', 'index.html'))).toBe(false);
  });

  it('isRegressionReport rejects a file without the note key and one with a missing number', () => {
    const good = { v: 1, seed: 1, evalsPerStep: 500, trials: AGENTS.trials, note: 'not-human-outcomes', niches: 0, agents: [] };
    expect(isRegressionReport(good)).toBe(true);
    expect(isRegressionReport({ ...good, note: 'x' })).toBe(false);
    expect(isRegressionReport({ ...good, seed: 'a' })).toBe(false);
    expect(isRegressionReport({ ...good, agents: [{ agent: 'pointer', unit: 'ms', points: [{ param: 4 }] }] })).toBe(false);
  });
});
