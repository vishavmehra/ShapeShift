// tools/check-thresholds.mjs: the R9 ratchet (CLAUDE.md 4.2; gaps T-532, T-557). A tunable number declared outside
// config/thresholds.ts fails unless the baseline lists it; a listed entry that is gone fails too.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const tools = join(dirname(fileURLToPath(import.meta.url)), '..');
const scratch = [];
afterEach(() => scratch.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));

/** A tree holding `files` (path under packages/core/src -> text) and a baseline file; returns [root, baseline path]. */
function tree(files, baseline = { fixed: {}, owed: {} }) {
  const dir = mkdtempSync(join(tmpdir(), 'ss-r9-'));
  scratch.push(dir);
  const all = { 'config/thresholds.ts': 'export const DWELL_MS = 800;\nexport const HIT_PX = 56;\n', 'a.ts': 'export const a = 1;\n', ...files };
  for (const [rel, text] of Object.entries(all)) {
    mkdirSync(dirname(join(dir, 'packages/core/src', rel)), { recursive: true });
    writeFileSync(join(dir, 'packages/core/src', rel), text);
  }
  writeFileSync(join(dir, 'baseline.json'), JSON.stringify(baseline));
  return [dir, join(dir, 'baseline.json')];
}
const run = (files, baseline) => {
  const [dir, base] = tree(files, baseline);
  const r = spawnSync(process.execPath, [join(tools, 'check-thresholds.mjs'), '--root', dir, '--baseline', base], { encoding: 'utf8' });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
};

describe('check-thresholds: new tunable numbers', () => {
  const bad = {
    'a time in ms': 'const SLOW_MS = 1200;',
    'a size in px, exported and typed': 'export const TARGET_PX: number = 44;',
    'a count with an underscore number': 'const MAX_ITEMS_COUNT = 10_000;',
    'a product of numbers': 'const HOLD_TIMEOUT = 5 * 60 * 1000;',
    'a ratio with a decimal': 'const MIN_RATIO = 0.35 as const;',
    'a negative limit': 'const SCROLL_MIN = -40;',
  };
  it('refuses each, once, with file and line and without printing the number', () => {
    const files = Object.fromEntries(Object.entries(bad).map(([name, line], i) => [`m${i}.ts`, `${line}\n`]));
    const r = run(files);
    expect(r.code).toBe(1);
    Object.keys(bad).forEach((name, i) => expect(r.out, name).toMatch(new RegExp(`FAIL packages/core/src/m${i}\\.ts:1: [A-Z_0-9]+ is a tunable number outside config/thresholds\\.ts`)));
    expect(r.out).not.toMatch(/1200|10_000|0\.35/);
  });
  it('refuses a timer with a literal delay, and not one with a constant or a one-digit delay', () => {
    expect(run({ 't.ts': 'setTimeout(() => go(), 250);\n' }).out).toMatch(/t\.ts:1: setTimeout with a literal delay/);
    expect(run({ 't.ts': 'setInterval(tick, 1_000);\n' }).out).toMatch(/setInterval with a literal delay/);
    expect(run({ 't.ts': 'setTimeout(() => go(), DWELL_MS);\nsetTimeout(next, 0);\n' }).code).toBe(0);
  });
  it('lets through what is not a tunable: other names, non-numbers, comments, tests and thresholds.ts itself', () => {
    const r = run({
      'ok.ts':
        '// const OLD_MS = 5;\nconst BYTES = 32;\nconst LIMIT_NAME = "x";\nconst ACROSS = [0.5, 0.1];\nconst SIZE_PX = HIT_PX;\nconst lower_ms = 5;\nconst WIDTH_PX = HIT_PX * 2;\n',
      'config/thresholds.ts': 'export const DWELL_MS = 800;\nexport const NEW_MS = 900;\n',
    });
    expect(r.out).not.toMatch(/FAIL/);
    expect(r.code).toBe(0);
  });
});

describe('check-thresholds: the baseline', () => {
  const base = (key, bucket = 'owed') => ({ fixed: {}, owed: {}, [bucket]: { [key]: 'why' } });
  it('lets a listed entry through, in either list', () => {
    for (const bucket of ['owed', 'fixed']) expect(run({ 'x.ts': 'const SLOW_MS = 1200;\n' }, base('packages/core/src/x.ts:SLOW_MS', bucket)).code, bucket).toBe(0);
    expect(run({ 'x.ts': 'setTimeout(go, 250);\n' }, base('packages/core/src/x.ts:setTimeout(250)')).code).toBe(0);
  });
  it('knows the entry by file and name: the same name in another file is new', () => {
    const r = run({ 'x.ts': 'const SLOW_MS = 1200;\n', 'y.ts': 'const SLOW_MS = 1200;\n' }, base('packages/core/src/x.ts:SLOW_MS'));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/y\.ts:1: SLOW_MS/);
    expect(r.out).not.toMatch(/x\.ts:1/);
  });
  it('fails on a listed entry that is gone, so the list only shrinks', () => {
    const r = run({}, base('packages/core/src/x.ts:SLOW_MS'));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/"packages\/core\/src\/x\.ts:SLOW_MS" is no longer in the code; remove the entry/);
  });
  it('fails, not passes, when the baseline cannot be read, or the source folder is missing', () => {
    const [dir] = tree({});
    const bad = spawnSync(process.execPath, [join(tools, 'check-thresholds.mjs'), '--root', dir, '--baseline', join(dir, 'nope.json')], { encoding: 'utf8' });
    expect(bad.status).toBe(1);
    expect(`${bad.stdout}${bad.stderr}`).toMatch(/cannot read the baseline/);
    rmSync(join(dir, 'packages'), { recursive: true });
    const missing = spawnSync(process.execPath, [join(tools, 'check-thresholds.mjs'), '--root', dir, '--baseline', join(dir, 'baseline.json')], { encoding: 'utf8' });
    expect(missing.status).toBe(1);
  });
});

describe('this repository', () => {
  it('has no tunable number outside thresholds.ts that the baseline does not name', () => {
    const r = spawnSync(process.execPath, [join(tools, 'check-thresholds.mjs')], { encoding: 'utf8' });
    expect(`${r.stdout}${r.stderr}`).not.toMatch(/FAIL/);
    expect(r.status).toBe(0);
  });
});
