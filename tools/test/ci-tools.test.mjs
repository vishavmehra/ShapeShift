// Proves two CI tools that would otherwise rot silently:
//   tools/check-runtime-integrity.mjs --against   the pin must describe upstream's runtime exactly
//   tools/no-skips-reporter.mjs                   a skipped test must fail the job
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const tools = join(dirname(fileURLToPath(import.meta.url)), '..');
const scratch = [];
afterEach(() => scratch.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));
const tmp = () => {
  const dir = mkdtempSync(join(tmpdir(), 'ss-ci-tools-'));
  scratch.push(dir);
  return dir;
};
const write = (dir, rel, text) => {
  mkdirSync(dirname(join(dir, rel)), { recursive: true });
  writeFileSync(join(dir, rel), text);
};
const sha = (text) => createHash('sha256').update(text).digest('hex');

describe('check-runtime-integrity --against', () => {
  // A throwaway repo root holding a copy of the checker and a pin for two files.
  function against(upstream) {
    const root = tmp();
    mkdirSync(join(root, 'tools'));
    cpSync(join(tools, 'check-runtime-integrity.mjs'), join(root, 'tools/check-runtime-integrity.mjs'));
    const files = { 'engine.js': sha('engine\n'), 'lib/util.js': sha('util\n') };
    write(root, 'tools/runtime-integrity.json', JSON.stringify({ upstream: 'https://example.invalid/x', commit: 'c'.repeat(40), sourceDir: 'runtime', files }));
    const dir = join(root, 'upstream');
    for (const [rel, text] of Object.entries(upstream)) write(dir, rel, text);
    const r = spawnSync(process.execPath, [join(root, 'tools/check-runtime-integrity.mjs'), '--against', dir], { encoding: 'utf8' });
    return { code: r.status, out: `${r.stdout}${r.stderr}` };
  }
  const exact = { 'engine.js': 'engine\n', 'lib/util.js': 'util\n' };

  it('passes when upstream holds exactly the pinned files, ignoring its Markdown', () => {
    expect(against({ ...exact, 'README.md': '# not vendored\n' }).code).toBe(0);
  });
  it('fails on a changed byte, including CRLF line endings', () => {
    const r = against({ ...exact, 'engine.js': 'engine\r\n' });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/CHANGED upstream\/engine\.js/);
  });
  it('fails on a pinned file missing upstream and on an unpinned non-Markdown file', () => {
    expect(against({ 'engine.js': 'engine\n' }).out).toMatch(/MISSING upstream\/lib\/util\.js/);
    expect(against({ ...exact, 'extra.js': 'x\n' }).out).toMatch(/EXTRA upstream\/extra\.js/);
  });
});

describe('no-skips-reporter', () => {
  function run(testSource) {
    const dir = tmp();
    write(dir, 'sample.test.mjs', testSource);
    const reporter = pathToFileURL(join(tools, 'no-skips-reporter.mjs')).href;
    const r = spawnSync(process.execPath, ['--test', `--test-reporter=${reporter}`, join(dir, 'sample.test.mjs')], { encoding: 'utf8' });
    return { code: r.status, out: `${r.stdout}${r.stderr}` };
  }
  const head = "import test from 'node:test';\n";

  it('passes when every test runs', () => {
    expect(run(`${head}test('runs', () => {});\n`).code).toBe(0);
  });
  it('fails, naming the test, when a test is skipped', () => {
    const r = run(`${head}test('needs the clone', { skip: 'no clone here' }, () => {});\ntest('runs', () => {});\n`);
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/SKIPPED IN CI: needs the clone \(no clone here\)/);
  });
});
