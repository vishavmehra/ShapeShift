// NEW-40: the engine bundle's gzip budget binds the production build only. A local or preview build reports its size and does not fail; what goes
// live (tools/check-production-build.mjs, deploy/stage.mjs) is held to the budget on the file itself. Pure rules, then the two scripts on fixtures.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { BUDGET_GZIP, budgetVerdict, bundleSizeProblems, gzipSize } from '../lib/bundle-budget.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const scratch = [];
afterEach(() => scratch.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));
const JS = BUDGET_GZIP['shapeshift.js'];

describe('budgetVerdict', () => {
  it('production: over budget fails, within does not', () => {
    expect(budgetVerdict(JS + 1, JS, 'production')).toEqual({ text: 'OVER', fails: true });
    expect(budgetVerdict(JS, JS, 'production')).toEqual({ text: 'within', fails: false });
  });
  it.each(['local', 'preview'])('%s: over budget is reported with the reason and does not fail', (name) => {
    expect(budgetVerdict(JS + 1, JS, name)).toEqual({ text: `over (${name} build, budget binds production)`, fails: false });
    expect(budgetVerdict(JS - 1, JS, name)).toEqual({ text: 'within', fails: false });
  });
  it('an unknown environment name never fails the build (build-env refuses it before this runs)', () => expect(budgetVerdict(JS + 1, JS, 'staging').fails).toBe(false));
});

describe('bundleSizeProblems', () => {
  /** A shapeshift/ folder whose shapeshift.js is `size` random bytes: gzip cannot shrink it, so the gzip size is about `size`. */
  function folder(size) {
    const dir = mkdtempSync(join(tmpdir(), 'ss-budget-'));
    scratch.push(dir);
    if (size !== undefined) writeFileSync(join(dir, 'shapeshift.js'), randomBytes(size));
    return dir;
  }
  it('names a file over its budget, with the size and the budget', () => {
    const [problem, ...rest] = bundleSizeProblems(folder(JS + 20_000));
    expect(rest).toEqual([]);
    expect(problem).toMatch(/^shapeshift\.js is 1[23]\d\.\d KB gzip, over the production budget of 120\.0 KB \(D-80\)$/);
  });
  it('is empty within the budget, and when the file is not there (stage reports a missing engine file itself)', () => {
    expect(bundleSizeProblems(folder(JS - 20_000))).toEqual([]);
    expect(bundleSizeProblems(folder(undefined))).toEqual([]);
  });
  it('counts gzip level 9, the size a visitor receives', () => expect(gzipSize(Buffer.alloc(100_000))).toBeLessThan(200));
});

describe('check-production-build.mjs holds a production bundle to the budget', () => {
  const run = (js) => {
    const sites = mkdtempSync(join(tmpdir(), 'ss-sites-'));
    scratch.push(sites);
    mkdirSync(join(sites, 'a/shapeshift'), { recursive: true });
    writeFileSync(join(sites, 'a/agent-manifest.json'), '{}');
    writeFileSync(join(sites, 'a/shapeshift/build-info.json'), '{"v":1,"env":"production","allowFaults":false,"debug":false}');
    if (js !== undefined) writeFileSync(join(sites, 'a/shapeshift/shapeshift.js'), js);
    const r = spawnSync(process.execPath, [join(root, 'tools/check-production-build.mjs')], { encoding: 'utf8', env: { ...process.env, SHAPESHIFT_SITES_DIR: sites } });
    return { code: r.status, out: r.stdout + r.stderr };
  };
  it('passes a production record with a bundle within the budget', () => {
    const r = run(randomBytes(JS - 20_000));
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/ok {3}sites\/a: production build, faults off, within the size budget/);
  });
  it('fails a production record whose bundle is over the budget, naming the file and the sizes', () => {
    const r = run(randomBytes(JS + 20_000));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL sites\/a\/shapeshift: shapeshift\.js is .* KB gzip, over the production budget of 120\.0 KB/);
  });
});

describe('the wiring', () => {
  const read = (path) => readFileSync(join(root, path), 'utf8');
  it('build-core takes its exit code from the verdict, which only production can fail', () => {
    const src = read('tools/build-core.mjs');
    expect(src).toMatch(/const verdict = budgetVerdict\(gzip, budget, env\.name\);\n\s+over \|\|= verdict\.fails;/);
    expect(src).toMatch(/process\.exitCode = over \? 1 : 0;/);
    expect(src).not.toMatch(/ENFORCE_BUDGET|120 \* 1024/);
  });
  it('deploy/stage.mjs checks the size in the same list as the build record, before it copies', () => {
    const src = read('deploy/stage.mjs');
    expect(src).toMatch(/bundleSizeProblems\(join\(src, 'shapeshift'\)\)/);
    expect(src.indexOf('bundleSizeProblems(join(src')).toBeLessThan(src.indexOf('return { problems, files: [] }'));
    expect(src.indexOf('bundleSizeProblems(join(src')).toBeLessThan(src.indexOf('const out = outDir(site)'));
  });
});
