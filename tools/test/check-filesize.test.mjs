// tools/check-filesize.mjs (gaps T-584, T-581, T-614): source over 450 lines fails, source over 300 and a test over 600 only
// warn, and a module of packages/core/src over its budget in tools/module-budgets.json fails. One tree per outcome (one process start each: they are slow on a busy machine), then the real tree.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const tools = join(dirname(fileURLToPath(import.meta.url)), '..');
const scratch = [];
afterEach(() => scratch.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));

/** tools/module-budgets.json with these budgets. */
const budgets = (obj) => JSON.stringify({ budgets: obj });
/** A file of exactly `n` lines (with a final newline). */
const lines = (n) => `${Array.from({ length: n }, (_, i) => `export const v${i} = ${i};`).join('\n')}\n`;
function tree(files) {
  const dir = mkdtempSync(join(tmpdir(), 'ss-size-'));
  scratch.push(dir);
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), text);
  }
  return dir;
}
const run = (args) => {
  const r = spawnSync(process.execPath, [join(tools, 'check-filesize.mjs'), ...args], { encoding: 'utf8' });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
};
const lineFor = (out, prefix, name) => out.split('\n').find((l) => l.startsWith(prefix) && l.includes(name)) ?? null;

describe('source and test limits', () => {
  const r = run([
    '--root',
    tree({
      'packages/core/src/at-300.ts': lines(300),
      'packages/core/src/at-301.ts': lines(301),
      'packages/core/src/at-450.ts': lines(450),
      'packages/proxy/functions/llm/at-320.js': lines(320),
      'tools/at-310.mjs': lines(310),
      'packages/core/test/at-600.test.ts': lines(600),
      'packages/core/test/at-601.test.ts': lines(601),
      'tests/e2e/at-1000.spec.ts': lines(1000),
      'tools/node_modules/pkg/skipped.js': lines(900),
      'packages/core/src/dist/skipped.js': lines(900),
      'tools/module-budgets.json': budgets({ 'at-300.ts': 300, 'at-301.ts': 301, 'at-450.ts': 450 }),
    }),
  ]);
  it('passes with warnings: nothing is over the hard limit', () => {
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/ok .*none over 450 lines \(6 warning\(s\)\)/);
    expect(r.out).not.toMatch(/FAIL/);
  });
  it('warns on source over 300 lines, in the engine, the proxy functions and the tools', () => {
    for (const name of ['at-301.ts', 'at-450.ts', 'at-320.js', 'at-310.mjs']) {
      expect(lineFor(r.out, 'WARN ', name), name).toMatch(/over the soft limit of 300/);
    }
    expect(lineFor(r.out, 'WARN ', 'at-300.ts')).toBeNull();
  });
  it('warns on a test over 600 lines and never fails it', () => {
    expect(lineFor(r.out, 'WARN ', 'at-601.test.ts')).toMatch(/over the 600 for a test file/);
    expect(lineFor(r.out, 'WARN ', 'at-1000.spec.ts')).toMatch(/over the 600 for a test file/);
    expect(lineFor(r.out, 'WARN ', 'at-600.test.ts')).toBeNull();
  });
  it('skips node_modules and generated folders', () => {
    expect(r.out).not.toContain('skipped.js');
  });
});

describe('the hard limit', () => {
  it('fails on source over 450 lines and names the file, the count and the limit', () => {
    const out = run(['--root', tree({
      'packages/core/src/big.ts': lines(451),
      'packages/core/src/small.ts': lines(5),
      'tools/module-budgets.json': budgets({ 'big.ts': 500, 'small.ts': 10 }),
    })]);
    expect(out.code).toBe(1);
    expect(lineFor(out.out, 'FAIL ', 'packages/core/src/big.ts')).toMatch(/451 lines, over the hard limit of 450/);
    expect(lineFor(out.out, 'FAIL ', 'small.ts')).toBeNull();
  });
  it('fails when nothing could be measured, so a wrong --root cannot pass', () => {
    const out = run(['--root', tree({ 'README.txt': 'x\n' })]);
    expect(out.code).toBe(1);
    expect(out.out).toMatch(/nothing was measured/);
  });
});

describe('module budgets', () => {
  const r = run([
    '--root',
    tree({
      'packages/core/src/boot.ts': lines(10),
      'packages/core/src/flow/a.ts': lines(60),
      'packages/core/src/flow/sub/b.ts': lines(50),
      'packages/core/src/newmod/c.ts': lines(5),
      'packages/core/src/exact/d.ts': lines(20),
      'packages/core/src/json-only/x.json': '{}\n',
      'tools/module-budgets.json': budgets({ 'boot.ts': 150, flow: 100, exact: 20, gone: 100 }),
    }),
  ]);
  it('fails a folder over its budget, counting the whole folder, and names the folder, the size and the budget', () => {
    expect(r.code).toBe(1);
    expect(lineFor(r.out, 'FAIL ', 'packages/core/src/flow')).toMatch(/110 lines, over its budget of 100/);
  });
  it('fails a module with no entry, and an entry whose module is gone', () => {
    expect(lineFor(r.out, 'FAIL ', 'packages/core/src/newmod')).toMatch(/5 lines and no budget/);
    expect(lineFor(r.out, 'FAIL ', '"gone"')).toMatch(/is not a module of packages\/core\/src any more/);
  });
  it('passes a module exactly at its budget, a root file under it, and a folder with no .ts file', () => {
    for (const name of ['boot.ts', 'src/exact', 'json-only']) expect(lineFor(r.out, 'FAIL ', name), name).toBeNull();
  });
  it('fails when the budgets file is missing or is not a budgets object', () => {
    const missing = run(['--root', tree({ 'packages/core/src/boot.ts': lines(10) })]);
    expect(missing.code).toBe(1);
    expect(lineFor(missing.out, 'FAIL ', 'module-budgets.json')).toMatch(/missing/);
    const broken = run(['--root', tree({ 'packages/core/src/boot.ts': lines(10), 'tools/module-budgets.json': '[1, 2' })]);
    expect(broken.code).toBe(1);
    expect(lineFor(broken.out, 'FAIL ', 'module-budgets.json')).toMatch(/not valid JSON/);
  });
  it('passes, and counts the modules, when every one is within its budget', () => {
    const ok = run(['--root', tree({ 'packages/core/src/boot.ts': lines(10), 'packages/core/src/a/x.ts': lines(3), 'tools/module-budgets.json': budgets({ 'boot.ts': 10, a: 3 }) })]);
    expect(ok.code).toBe(0);
    expect(ok.out).toMatch(/2 module\(s\) within budget/);
  });
});

describe('over this repository', () => {
  it('has no source file over the hard limit (T-584)', () => {
    const out = run([]);
    expect(out.out).not.toMatch(/FAIL/);
    expect(out.out).toMatch(/ok .*none over 450 lines.*\d+ module\(s\) within budget/);
    expect(out.code).toBe(0);
  });
});
