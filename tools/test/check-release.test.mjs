// tools/check-release.mjs: the review gate for copy tables (content.md section 11, step 6; gap T-449). Pending is fine
// in development and an error in a release; a contradiction or a broken file is an error in both.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const tools = join(dirname(fileURLToPath(import.meta.url)), '..');
const repo = join(tools, '..');
const scratch = [];
afterEach(() => scratch.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));

const table = (meta) => JSON.stringify({ meta: { locale: 'en-IN', version: 1, ...meta }, 'a.b': { text: 'x' } });
const REVIEWED = { reviewedBy: 'Asha Rao', reviewedOn: '2027-01-02' };
const PENDING = { reviewedBy: 'pending' };

/** A tree with the core table and one site, plus `extra` files (path -> text). */
function tree(extra = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ss-release-'));
  scratch.push(dir);
  const files = {
    'packages/core/src/copy/en.json': table(REVIEWED),
    'sites/hotel/agent-manifest.json': '{}',
    'sites/hotel/copy/en.json': table(REVIEWED),
    ...extra,
  };
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), text);
  }
  return dir;
}
const run = (dir, ...flags) => {
  const r = spawnSync(process.execPath, [join(tools, 'check-release.mjs'), '--root', dir, ...flags], { encoding: 'utf8' });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
};

describe('check-release: reviewed tables', () => {
  it('pass in both modes', () => {
    const dir = tree();
    expect(run(dir).code).toBe(0);
    const r = run(dir, '--release');
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/ok   2 copy table\(s\) reviewed/);
  });
});

describe('check-release: pending', () => {
  const dir = () => tree({ 'sites/hotel/copy/hi.json': table({ locale: 'hi-IN', ...PENDING }) });
  it('is allowed in development, and says how many', () => {
    const r = run(dir());
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/3 copy table\(s\): 2 reviewed, 1 pending/);
  });
  it('fails a release, naming the file and not the reviewer', () => {
    const r = run(dir(), '--release');
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL sites\/hotel\/copy\/hi\.json: is still "pending"/);
    expect(r.out).not.toContain('Asha Rao');
    expect(r.out).toMatch(/2 of 3 copy table\(s\) reviewed/);
  });
  it('is read whatever its case or spacing', () => {
    for (const reviewedBy of ['Pending', ' PENDING ']) {
      expect(run(tree({ 'sites/hotel/copy/hi.json': table({ reviewedBy }) }), '--release').code, reviewedBy).toBe(1);
    }
  });
});

describe('check-release: what a release also refuses', () => {
  const release = (meta) => run(tree({ 'sites/hotel/copy/hi.json': table({ locale: 'hi-IN', ...meta }) }), '--release');
  it('a table with no reviewedBy at all, a blank one, or a non-string one', () => {
    for (const meta of [{}, { reviewedBy: '' }, { reviewedBy: '   ' }, { reviewedBy: 7 }]) {
      const r = release(meta);
      expect(r.code, JSON.stringify(meta)).toBe(1);
      expect(r.out).toMatch(/FAIL sites\/hotel\/copy\/hi\.json: has no reviewedBy/);
    }
  });
  it('a reviewer with no date, or with a date that is not a date', () => {
    for (const reviewedOn of [undefined, '', '2027-1-2', '2027-02-30', 'soon', 20270102, null]) {
      const r = release({ reviewedBy: 'Asha Rao', ...(reviewedOn === undefined ? {} : { reviewedOn }) });
      expect(r.code, String(reviewedOn)).toBe(1);
      expect(r.out).toMatch(/names a reviewer but has no valid reviewedOn/);
    }
  });
});

describe('check-release: errors in every mode', () => {
  it('a review date with "pending" or with no reviewer', () => {
    for (const meta of [{ reviewedBy: 'pending', reviewedOn: '2027-01-02' }, { reviewedOn: '2027-01-02' }]) {
      const dir = tree({ 'sites/hotel/copy/hi.json': table({ locale: 'hi-IN', ...meta }) });
      for (const flags of [[], ['--release']]) {
        const r = run(dir, ...flags);
        expect(r.code, JSON.stringify([meta, flags])).toBe(1);
        expect(r.out).toMatch(/has a reviewedOn date without a reviewer/);
      }
    }
  });
  it('a file that is not JSON', () => {
    const r = run(tree({ 'sites/hotel/copy/hi.json': '{ not json' }));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL sites\/hotel\/copy\/hi\.json: not valid JSON/);
  });
  it('a wrong root, so a typo cannot pass', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ss-release-'));
    scratch.push(dir);
    expect(run(dir).code).toBe(1);
    expect(run(dir, '--release').out).toMatch(/no copy tables found/);
  });
  it('only plain key lists, which have no meta: nothing to read is an error, not a pass', () => {
    const dir = tree({});
    writeFileSync(join(dir, 'packages/core/src/copy/en.json'), '{"a":"b"}');
    writeFileSync(join(dir, 'sites/hotel/copy/en.json'), '{"a":"b"}');
    expect(run(dir).out).toMatch(/no copy table with a meta object/);
  });
});

describe('check-release: files with no meta', () => {
  it('are not copy tables (the public-page source lists) and are skipped', () => {
    const r = run(tree({ 'sites/hotel/copy/public.en.json': '{"more.h":{"text":"More"}}' }), '--release');
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/ok   2 copy table/);
  });
});

describe('this repository', () => {
  it('has no table that contradicts itself or is not JSON (pending is allowed outside a release)', () => {
    const r = run(repo);
    expect(r.out).not.toMatch(/FAIL/);
    expect(r.code).toBe(0);
  });
  it('is gated in deploy.yml behind a `release` input that is off by default, and before anything is deployed', () => {
    const scripts = JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8')).scripts;
    expect(scripts['check:release']).toBe('node tools/check-release.mjs --release');
    expect(scripts.check).not.toContain('check:release'); // a pending Hindi review must not stop development
    const deploy = readFileSync(join(repo, '.github/workflows/deploy.yml'), 'utf8');
    expect(deploy).toMatch(/\n {6}release:\n(?: {8}.*\n)*? {8}type: boolean\n(?: {8}.*\n)*? {8}default: false\n/);
    const step = deploy.indexOf('npm run check:release');
    expect(step).toBeGreaterThan(0);
    expect(deploy.slice(deploy.lastIndexOf('\n      - ', step), step)).toMatch(/if: \$\{\{ inputs\.release \}\}/);
    expect(step).toBeLessThan(deploy.indexOf('node deploy/stage.mjs'));
  });
});
