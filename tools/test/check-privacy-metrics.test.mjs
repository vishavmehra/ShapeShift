// tools/check-privacy-metrics.mjs (gap T-464): the four numbers of privacy.md 10O. The three counted from files each get a passing and a failing
// tree; the fourth ("privacy tests 100%") is read from Playwright reports, so each way a report can be missing, empty, skipped or red is a case.
// Layer A always runs (CI has no docs/); layer B ties the targets to the table in privacy.md 10O where docs/ exists (it is never committed).
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { ENGINES, REPORTS, TARGETS, allGreen, familyWords, measure, privacyRows, privacyRuns, rowFamilies, tagValues } from '../check-privacy-metrics.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const script = join(root, 'tools', 'check-privacy-metrics.mjs');
const scratch = [];
afterEach(() => scratch.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));

const PROFILE = "export const PRESET_FAMILIES = ['lean', 'large-simple', 'one-step'] as const;\nexport type PresetFamily = (typeof PRESET_FAMILIES)[number];\n";
const PRESETS = "const ROWS = {\n  a: { c: 'C1', f: 'lean', t: 1 },\n  b: { c: 'C3', f: 'large-simple', t: 2 },\n  c: { c: 'C4', f: 'one-step', t: 3 },\n};\n";
const BASE = {
  'sites/hotel/agent-manifest.json': '{}\n',
  'sites/hotel/index.html': '<h1>Hotel</h1>\n<script type="module" src="/shapeshift/shapeshift.js"></script>\n',
  'packages/core/src/types/profile.ts': PROFILE,
  'packages/core/src/steward/presets.ts': PRESETS,
  'packages/proxy/wrangler.toml': '[[durable_objects.bindings]]\nname = "LIMITER"\nclass_name = "Limiter"\n',
};
function tree(extra = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ss-pmetrics-'));
  scratch.push(dir);
  for (const [rel, text] of Object.entries({ ...BASE, ...extra })) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), text);
  }
  return dir;
}

/** A Playwright JSON report (the shape build-conformance.mjs reads): `tests` is [[file, status], ...], all in one project. */
const report = (tests) => ({
  suites: tests.map(([file, status], n) => ({ title: file, file, specs: [{ title: `t${n}`, file, tests: [{ projectName: 'e2e-x', status }] }] })),
});
const PRIVACY = 'e2e/privacy.spec.ts';
const writeReports = (dir, byEngine) => {
  mkdirSync(join(dir, '.cache', 'conformance'), { recursive: true });
  for (const [engine, content] of Object.entries(byEngine)) writeFileSync(join(dir, '.cache', 'conformance', REPORTS[engine]), typeof content === 'string' ? content : JSON.stringify(content));
};
const green = report([[PRIVACY, 'expected'], [PRIVACY, 'expected']]);

describe('the tag values (3, from PRESET_FAMILIES, and every preset row names one)', () => {
  it('parses the words of the declaration, with or without comments inside', () => {
    expect(familyWords(PROFILE)).toEqual(['lean', 'large-simple', 'one-step']);
    expect(familyWords("export const PRESET_FAMILIES = [\n  'a', // first\n  \"b\",\n] as const;")).toEqual(['a', 'b']);
  });
  it('returns null when the declaration is gone, so a rename cannot read as "0 words" and pass', () => {
    expect(familyWords('export const FAMILIES = [];')).toBeNull();
  });
  it('reads the family of each preset row', () => {
    expect(rowFamilies(PRESETS)).toEqual(['lean', 'large-simple', 'one-step']);
  });
  it('the base tree has 3 words and no problem', () => {
    expect(tagValues(tree())).toEqual({ words: ['lean', 'large-simple', 'one-step'], problems: [] });
  });
  it('a fourth family word is counted (4, not 3)', () => {
    const t = tagValues(tree({ 'packages/core/src/types/profile.ts': PROFILE.replace("'one-step'", "'one-step', 'extra'") }));
    expect(t.words).toHaveLength(4);
    expect(t.problems.join()).toContain('no preset uses family "extra"');
  });
  it('a preset row that names a family outside the set is a problem', () => {
    const t = tagValues(tree({ 'packages/core/src/steward/presets.ts': PRESETS.replace("f: 'lean'", "f: 'hc-user'") }));
    expect(t.problems.join()).toContain('"hc-user", which is not in PRESET_FAMILIES');
  });
  it('a moved or renamed file is a problem, not zero', () => {
    expect(tagValues(tree({ 'packages/core/src/types/profile.ts': 'export const X = 1;\n' })).problems.join()).toContain('out of date');
    expect(tagValues(mkdtempSyncTracked()).problems.join()).toContain('not found');
  });
});
function mkdtempSyncTracked() {
  const dir = mkdtempSync(join(tmpdir(), 'ss-pmetrics-empty-'));
  scratch.push(dir);
  return dir;
}

describe('server stores and third-party loads, counted', () => {
  it('the base tree counts 0 and 0 (a Durable Object binding is not a store; a script from our own origin is not third-party)', () => {
    const m = measure(tree());
    expect([m.stores.count, m.scripts.count, m.problems]).toEqual([0, 0, []]);
  });
  it('a KV, an R2 and a D1 binding are 3 stores, named by file', () => {
    const toml = `${BASE['packages/proxy/wrangler.toml']}[[kv_namespaces]]\nbinding = "K"\n[[r2_buckets]]\nbinding = "R"\n[[d1_databases]]\nbinding = "D"\n`;
    const m = measure(tree({ 'packages/proxy/wrangler.toml': toml }));
    expect(m.stores.count).toBe(3);
    expect(m.stores.where).toEqual(['packages/proxy/wrangler.toml (3)']);
  });
  it('a binding that is only commented out is not a store', () => {
    const m = measure(tree({ 'packages/proxy/wrangler.toml': `${BASE['packages/proxy/wrangler.toml']}# [[kv_namespaces]]\n` }));
    expect(m.stores.count).toBe(0);
  });
  it('a script, a stylesheet and an @import from another origin are 3 third-party loads', () => {
    const m = measure(
      tree({
        'sites/hotel/a.html': '<h1>a</h1><script src="https://cdn.example.net/x.js"></script>\n<link rel="stylesheet" href="https://fonts.example.net/c.css">\n',
        'sites/hotel/b.css': '@import "https://fonts.example.net/d.css";\n',
      }),
    );
    expect(m.scripts.count).toBe(3);
    expect(m.scripts.where.sort()).toEqual(['sites/hotel/a.html (2)', 'sites/hotel/b.css (1)']);
  });
  it('a link to another site (an anchor, a canonical link) is not a load', () => {
    const m = measure(tree({ 'sites/hotel/c.html': '<h1>c</h1><a href="https://example.net/">out</a><link rel="canonical" href="https://example.net/c">\n' }));
    expect(m.scripts.count).toBe(0);
  });
  it('no wrangler file at all is a problem, so "0 stores" is never "found nothing to read"', () => {
    const dir = tree();
    rmSync(join(dir, 'packages', 'proxy', 'wrangler.toml'));
    expect(measure(dir).problems.join()).toContain('no wrangler file found');
  });
});

describe('privacy tests passing, from the reports of real runs only', () => {
  it('counts only the tests of privacy.spec.ts and tells the outcomes apart', () => {
    const rows = privacyRows(report([[PRIVACY, 'expected'], [PRIVACY, 'expected'], [PRIVACY, 'skipped'], [PRIVACY, 'unexpected'], [PRIVACY, 'flaky'], ['e2e/gate.spec.ts', 'unexpected'], ['redteam/rt-01.spec.ts', 'expected']]));
    expect(rows).toEqual({ pass: 2, fail: 2, skipped: 1 }); // flaky failed once: not a clean pass
  });
  it('finds the spec in a nested suite and under a Windows-style path', () => {
    const nested = { suites: [{ title: 'e2e', file: 'e2e\\privacy.spec.ts', suites: [{ title: 'inner', specs: [{ title: 't', tests: [{ status: 'expected' }] }] }] }] };
    expect(privacyRows(nested)).toEqual({ pass: 1, fail: 0, skipped: 0 });
  });
  it('a missing report is "not run", never a pass', () => {
    const dir = tree();
    expect(privacyRuns(dir).map((r) => r.state)).toEqual(['not run', 'not run', 'not run']);
    expect(allGreen(privacyRuns(dir))).toBe(false);
  });
  it('a report that is not JSON, or has no privacy test in it, is not a pass either', () => {
    const dir = tree();
    writeReports(dir, { chromium: '{ not json', firefox: report([['e2e/gate.spec.ts', 'expected']]), webkit: green });
    const states = privacyRuns(dir).map((r) => r.state);
    expect(states).toEqual(['report is not JSON', 'no privacy tests in the report', 'ran']);
    expect(allGreen(privacyRuns(dir))).toBe(false);
  });
  it('100% needs all three engines, no skipped test and no failure', () => {
    const dir = tree();
    writeReports(dir, { chromium: green, firefox: green, webkit: green });
    expect(allGreen(privacyRuns(dir))).toBe(true);
    expect(ENGINES).toHaveLength(3);
  });
  it('one skipped (fixme) test, one failure, or one engine missing each break it', () => {
    const skipped = report([[PRIVACY, 'expected'], [PRIVACY, 'skipped']]);
    const red = report([[PRIVACY, 'expected'], [PRIVACY, 'unexpected']]);
    for (const byEngine of [{ chromium: skipped, firefox: green, webkit: green }, { chromium: green, firefox: red, webkit: green }, { chromium: green, firefox: green }]) {
      const dir = tree();
      writeReports(dir, byEngine);
      expect(allGreen(privacyRuns(dir))).toBe(false);
    }
  });
});

// Each case starts a node process (up to 3 s each on a busy machine), so the cases get a generous limit; it bounds the wait, not the check.
const SPAWN_LIMIT_MS = 60_000;
describe('the command', { timeout: SPAWN_LIMIT_MS }, () => {
  const run = (dir, ...args) => {
    const r = spawnSync(process.execPath, [script, '--root', dir, ...args], { encoding: 'utf8' });
    return { code: r.status, out: `${r.stdout}${r.stderr}` };
  };
  it('prints the three counts, reports the fourth as not run, and exits 0 by default; --require-tests turns "not run" into a failure', () => {
    const dir = tree();
    const plain = run(dir);
    expect(plain.code).toBe(0);
    expect(plain.out).toContain('tag values: 3 (lean, large-simple, one-step), target 3');
    expect(plain.out).toContain('privacy tests: chromium not run; firefox not run; webkit not run (not 100%, nothing is claimed)');
    const strict = run(dir, '--require-tests');
    expect(strict.code).toBe(1);
    expect(strict.out).toMatch(/FAIL privacy tests:/);
    writeReports(dir, { chromium: green, firefox: green, webkit: green });
    expect(run(dir, '--require-tests')).toMatchObject({ code: 0 });
  });
  it('a store or a third-party load fails the command by default', () => {
    const r = run(tree({ 'packages/proxy/wrangler.toml': '[[kv_namespaces]]\nbinding = "K"\n', 'sites/hotel/a.html': '<script src="https://cdn.example.net/x.js"></script>\n' }));
    expect(r.code).toBe(1);
    expect(r.out).toContain('server-side stores of visitor data: 1');
    expect(r.out).toContain('third-party loads on our pages: 1');
  });
});

describe('this repository', () => {
  const m = measure(root);
  it('has 3 tag values, 0 server stores and 0 third-party loads, and nothing is off', () => {
    expect([m.tag.words.length, m.stores.count, m.scripts.count]).toEqual([TARGETS.tagValues, TARGETS.serverStores, TARGETS.thirdPartyScripts]);
    expect(m.problems).toEqual([]);
  });
  it('the three words are the ones the Steward sends', () => {
    expect(m.tag.words).toEqual(['lean', 'large-simple', 'one-step']);
  });
});

// ---- layer B: the targets are the table in privacy.md 10O ---------------------------------------------------------------------------------------
const doc = join(root, 'docs', 'privacy.md');
describe.skipIf(!existsSync(doc))('B. privacy.md 10O "Privacy metrics" has the targets this tool checks', () => {
  const section = () => {
    const text = readFileSync(doc, 'utf8');
    const at = text.indexOf('# 10O. Privacy metrics');
    expect(at, 'heading "# 10O. Privacy metrics" not found').toBeGreaterThanOrEqual(0);
    return text.slice(at, text.indexOf('\n---', at) === -1 ? undefined : text.indexOf('\n---', at));
  };
  it('3 tag values, 0 server-side stores, 0 third-party scripts, 100% of privacy tests', () => {
    const rows = Object.fromEntries(
      section()
        .split(/\r?\n/)
        .filter((l) => l.startsWith('|'))
        .map((l) => l.replace(/^\||\|$/g, '').split('|').map((c) => c.trim()))
        .map(([metric, target]) => [metric, target]),
    );
    expect(rows['Distinct values of shared tag']).toMatch(new RegExp(`^${TARGETS.tagValues}\\b`));
    expect(rows['Server-side stores of visitor data']).toMatch(new RegExp(`^${TARGETS.serverStores}\\b`));
    expect(rows['Third-party scripts on our pages']).toMatch(new RegExp(`^${TARGETS.thirdPartyScripts}\\b`));
    expect(rows['Privacy tests passing']).toBe('100%');
  });
});
