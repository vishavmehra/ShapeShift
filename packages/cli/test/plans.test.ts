// attest/plans.json: the bodies behind the hashes, content-addressed, written by build and audit, checked by verify.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildSite } from '../src/build';
import type { AuditJob, BuildSet } from '../src/build';
import { run } from '../src/cli';
import { checkPlans, plansFileOf } from '../src/plans-file';
import { loadSite } from '../src/site-files';
import { HOTEL, TS, captureIo, cleanTempSites, ephemeralSeed, tempSite } from './helpers';

vi.setConfig({ testTimeout: 120_000 });
afterAll(cleanTempSites);

let set: BuildSet;
let jobs: readonly AuditJob[];
beforeAll(async () => {
  const built = await buildSite(await loadSite(HOTEL));
  if (!built.ok) throw new Error('hotel must build');
  set = built.set;
  jobs = built.jobs;
}, 120_000);

const cli = async (args: string[], env: Record<string, string> = {}): Promise<{ code: number; out: string; err: string }> => {
  const io = captureIo();
  const code = await run(args, env, io, process.cwd());
  return { code, out: io.outText(), err: io.errText() };
};

describe('plansFileOf and checkPlans', () => {
  it('holds one body per plan in build.json order, each hashing to its key', async () => {
    const file = plansFileOf(set, jobs);
    expect(Object.keys(file.plans)).toEqual(set.plans.map((p) => p.planHash));
    expect(await checkPlans(JSON.parse(JSON.stringify(file)), set)).toEqual([]);
  });

  it('a changed body, a missing body, an extra body and another catalog are each named', async () => {
    const file = JSON.parse(JSON.stringify(plansFileOf(set, jobs))) as { catalogHash: string; plans: Record<string, { step: string }> };
    const [first, second] = Object.keys(file.plans);
    if (first === undefined || second === undefined) throw new Error('hotel has plans');
    const bad = JSON.parse(JSON.stringify(file)) as typeof file;
    (bad.plans[first] as { step: string }).step = 'tampered';
    expect((await checkPlans(bad, set)).join('\n')).toContain('does not hash to its key');
    const lacking = JSON.parse(JSON.stringify(file)) as typeof file;
    delete lacking.plans[second];
    expect((await checkPlans(lacking, set)).join('\n')).toContain('no body for plan');
    const extra = JSON.parse(JSON.stringify(file)) as typeof file;
    extra.plans['0'.repeat(64)] = file.plans[first] as { step: string };
    expect((await checkPlans(extra, set)).join('\n')).toContain('the build does not have');
    expect(await checkPlans({ ...file, catalogHash: 'other' }, set)).toEqual(['the plans file is for another catalog']);
    expect(await checkPlans({ v: 2 }, set)).toEqual(['the plans file is not one this CLI wrote']);
  });
});

describe('build writes plans.json, verify checks it', () => {
  it('same set, same bytes; verify says the bodies match, and exits 3 for a tampered body', async () => {
    const dir = tempSite();
    expect((await cli(['build', dir, '--no-search'])).code).toBe(0);
    const text = readFileSync(join(dir, 'attest', 'plans.json'), 'utf8');
    expect((await cli(['build', dir, '--no-search'])).code).toBe(0);
    expect(readFileSync(join(dir, 'attest', 'plans.json'), 'utf8')).toBe(text);
    expect((await cli(['sign', dir, '--ts', TS], { SS_SIGNING_KEY: ephemeralSeed() })).code).toBe(0);
    const ok = await cli(['verify', dir]);
    expect(ok.code).toBe(0);
    expect(ok.out).toContain('plan bodies match their hashes');
    const file = JSON.parse(text) as { plans: Record<string, { step: string }> };
    const first = Object.keys(file.plans)[0] as string;
    (file.plans[first] as { step: string }).step = 'tampered';
    writeFileSync(join(dir, 'attest', 'plans.json'), JSON.stringify(file));
    const bad = await cli(['verify', dir]);
    expect(bad.code).toBe(3);
    expect(bad.err).toContain('does not hash to its key');
  });
});
