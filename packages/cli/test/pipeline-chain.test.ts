// How `shapeshift pipeline` chains its steps (T-274), with fakes for every step: the order, which steps a missing key or a site with no
// page skips, and that the first step to fail ends the run with its own code and nothing runs after it. The real steps are tested in their own
// files and end to end in pipeline.test.ts; nothing here builds, draws a page or signs.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pipeline } from '../src/pipeline';

const fake = vi.hoisted(() => {
  const state = { calls: [] as string[], codes: {} as Record<string, number>, rows: 1, signFlags: undefined as unknown };
  const run = (name: string) => async (): Promise<number> => {
    state.calls.push(name);
    return state.codes[name] ?? 0;
  };
  return { state, run };
});

vi.mock('../src/commands', () => ({ lint: fake.run('lint'), floor: fake.run('floor'), verify: fake.run('verify'), report: fake.run('report') }));
vi.mock('../src/build-commands', () => ({
  build: fake.run('build'),
  sign: async (_dir: string, flags: unknown) => {
    fake.state.signFlags = flags;
    return fake.run('sign')();
  },
  auditSite: async () => ({ code: await fake.run('audit')(), regression: Array.from({ length: fake.state.rows }, () => ({})), jobs: [] }),
  previousSet: () => ({ search: { seed: 7, evalsPerStep: 500 } }),
}));
vi.mock('../src/regress', () => ({ writeRegression: () => void fake.state.calls.push('regression') }));
vi.mock('../src/hindi-command', () => ({ hindiSweep: async () => void fake.state.calls.push('hindi') }));

/** The terminal as two lists; not `helpers.ts`, which loads the real CLI that this file replaces step by step. */
function captureIo(): { out(t: string): void; err(t: string): void; outText(): string; errText(): string } {
  const out: string[] = [];
  const err: string[] = [];
  return { out: (t) => void out.push(t), err: (t) => void err.push(t), outText: () => out.join('\n'), errText: () => err.join('\n') };
}

const KEY = 'a-signing-seed-that-must-never-be-printed';
const FULL = ['lint', 'build', 'audit', 'regression', 'hindi', 'floor', 'sign', 'verify', 'report'];
let dir = '';

beforeEach(() => {
  fake.state.calls = [];
  fake.state.codes = {};
  fake.state.rows = 1;
  fake.state.signFlags = undefined;
  dir = mkdtempSync(join(tmpdir(), 'ss-chain-'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html>');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('pipeline chaining', () => {
  it('runs lint, build, audit, the agents, the Hindi reader, floor, sign, verify and report, in that order', async () => {
    const io = captureIo();
    expect(await pipeline(dir, {}, { SS_SIGNING_KEY: KEY }, io)).toBe(0);
    expect(fake.state.calls).toEqual(FULL);
    const out = io.outText();
    const at = ['[1/7] lint', '[2/7] build', '[3/7] audit', '[4/7] regression agents', '[5/7] floor', '[6/7] sign and verify', '[7/7] report'].map((s) => out.indexOf(s));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(out + io.errText()).not.toContain(KEY);
  });

  it('passes the timestamp and key id to sign, and nothing else of the flags', async () => {
    await pipeline(dir, { ts: '2027-01-04T10:12:00Z', keyId: 'k1', seed: '5' }, { SS_SIGNING_KEY: KEY }, captureIo());
    expect(fake.state.signFlags).toEqual({ ts: '2027-01-04T10:12:00Z', keyId: 'k1' });
  });

  it.each([['unset', {}], ['empty', { SS_SIGNING_KEY: '' }]])('with the key %s it does not sign or verify, and says so', async (_name, env) => {
    const io = captureIo();
    expect(await pipeline(dir, {}, env, io)).toBe(0);
    expect(fake.state.calls).toEqual(FULL.filter((c) => c !== 'sign' && c !== 'verify'));
    expect(io.outText()).toContain('not signed: SS_SIGNING_KEY is not set');
  });

  it('on a site with no page it skips the floor and goes on', async () => {
    rmSync(join(dir, 'index.html'));
    const io = captureIo();
    expect(await pipeline(dir, {}, { SS_SIGNING_KEY: KEY }, io)).toBe(0);
    expect(fake.state.calls).toEqual(FULL.filter((c) => c !== 'floor'));
    expect(io.outText()).toContain('floor skipped');
  });

  it('with no layout to score it skips the agents but still runs the Hindi reader', async () => {
    fake.state.rows = 0;
    const io = captureIo();
    expect(await pipeline(dir, {}, {}, io)).toBe(0);
    expect(fake.state.calls).toEqual(['lint', 'build', 'audit', 'hindi', 'floor', 'report']);
    expect(io.outText()).toContain('regression sweep skipped');
  });

  it.each(FULL.filter((c) => c !== 'regression' && c !== 'hindi'))('a failing %s ends the run with its own code; nothing after it runs', async (step) => {
    fake.state.codes[step] = 3;
    const io = captureIo();
    expect(await pipeline(dir, {}, { SS_SIGNING_KEY: KEY }, io)).toBe(3);
    expect(fake.state.calls.at(-1)).toBe(step);
    expect(io.outText()).not.toContain('pipeline finished');
  });
});
