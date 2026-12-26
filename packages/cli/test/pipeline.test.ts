// `shapeshift pipeline`: lint, build, audit, the agents, floor, sign and verify, report, in one command, stopping at the
// first failing step. No search here (it is slow and has its own tests): the base mode plans go through the real browser audit.
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { run } from '../src/cli';
import { TS, captureIo, cleanTempSites, ephemeralSeed, tempSite } from './helpers';

vi.setConfig({ testTimeout: 600_000 });
afterAll(cleanTempSites);

const attest = (dir: string, name: string): string => join(dir, 'attest', name);

describe('pipeline', () => {
  it('runs every step in order and leaves the files the separate commands write; with no key it says it did not sign', async () => {
    const dir = tempSite();
    const io = captureIo();
    expect(await run(['pipeline', dir, '--no-search'], {}, io, process.cwd())).toBe(0);
    const out = io.outText();
    const order = ['[1/7] lint', '[2/7] build', '[3/7] audit', '[4/7] regression agents', '[5/7] floor', '[6/7] sign and verify', '[7/7] report'].map((s) => out.indexOf(s));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(out).toContain('regression sweep skipped');
    expect(out).toContain('floor skipped');
    expect(out).toContain('the Hindi reader needs'); // the temp site has no copy/hi.json: the reader says so and the pipeline goes on
    expect(out).toContain('not signed: SS_SIGNING_KEY is not set');
    for (const f of ['build.json', 'plans.json', 'report/index.html']) expect(existsSync(attest(dir, f)), f).toBe(true);
    for (const f of ['records.json', 'public-key.json', 'regression.json', 'hindi.json']) expect(existsSync(attest(dir, f)), f).toBe(false);
    // the build the audit wrote back says a browser audit stands behind it
    expect(JSON.parse(readFileSync(attest(dir, 'build.json'), 'utf8')).audit).toBe('browser-sandbox');
  });

  it('with the key in the environment it signs and verifies what it built; the key is never printed', async () => {
    const dir = tempSite();
    const seed = ephemeralSeed();
    const io = captureIo();
    expect(await run(['pipeline', dir, '--no-search', '--ts', TS], { SS_SIGNING_KEY: seed }, io, process.cwd())).toBe(0);
    expect(existsSync(attest(dir, 'records.json'))).toBe(true);
    expect(io.outText()).toContain('verified');
    expect(io.outText() + io.errText()).not.toContain(seed);
  });

  it('stops at the first failing step and returns its code, writing nothing after it', async () => {
    const dir = tempSite();
    rmSync(join(dir, 'shapeshift-flows.json'));
    const io = captureIo();
    expect(await run(['pipeline', dir, '--no-search'], {}, io, process.cwd())).toBe(1);
    expect(io.outText()).toContain('[1/7] lint');
    expect(io.outText()).not.toContain('[2/7]');
    expect(existsSync(attest(dir, 'build.json'))).toBe(false);
  });
});
