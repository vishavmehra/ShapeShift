// Keeps the CI wiring from rotting silently (gaps AR-44, SEC-83, ENV-38): the fault, regression, secrets, evals and head
// jobs exist and run the right commands, the new browser suites are in the components legs, every action is pinned by a
// full commit SHA, every `npm run` in the workflows names a script that exists, and the gitleaks config can only silence
// the generic key rule on named test folders (a real provider key must still be caught).
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
// A Windows working tree may hold CRLF (an editor wrote it); git stores and CI checks out LF (.gitattributes), and every pattern below expects LF.
const read = (rel) => readFileSync(join(root, rel), 'utf8').replaceAll('\r\n', '\n');
const ci =read('.github/workflows/ci.yml');
const browsers = read('.github/workflows/browsers.yml'); // the browser-suite jobs, split from ci.yml (R12)
const nightly = read('.github/workflows/nightly.yml');
const scripts = JSON.parse(read('package.json')).scripts;
const MATRIX = '${{ matrix.project }}';
/** The text of one top-level job, from its `  name:` line to the next job or the end, in ci.yml or browsers.yml. */
const job = (name) => {
  const text = [ci, browsers].find((t) => new RegExp(`^  ${name}:\\n`, 'm').test(t));
  expect(text, `job ${name}`).toBeDefined();
  const rest = text.slice(text.search(new RegExp(`^  ${name}:\\n`, 'm')) + 1);
  const next = rest.search(/\n {2}[a-z0-9-]+:\n/);
  return next === -1 ? rest : rest.slice(0, next);
};
/** The job ids of a workflow file, in order. */
const jobIds = (text) => [...text.slice(text.indexOf('\njobs:\n')).matchAll(/^ {2}([a-z0-9-]+):$/gm)].map((m) => m[1]);
/** The text between a top-level key and the next top-level key. */
const block = (text, key, next) => text.slice(text.indexOf(`\n${key}:`), text.indexOf(`\n${next}:`));

describe('ci.yml, browsers.yml and nightly.yml', () => {
  it('pin every action by a full 40-character commit SHA', () => {
    const uses = [...ci.split('\n'), ...browsers.split('\n'), ...nightly.split('\n')].filter((l) => /^\s*-?\s*uses:/.test(l));
    expect(uses.length).toBeGreaterThan(8);
    for (const line of uses) expect(line, line).toMatch(/uses: [\w./-]+@[0-9a-f]{40}\b/);
  });
  it('only run npm scripts that exist in package.json', () => {
    for (const [file, text] of [['ci.yml', ci], ['browsers.yml', browsers], ['nightly.yml', nightly]]) {
      const names = [...text.matchAll(/npm run ([\w:.-]+)/g)].map((m) => m[1]);
      expect(names.length, file).toBeGreaterThan(0);
      for (const name of names) expect(scripts, `${file}: npm run ${name}`).toHaveProperty(name);
    }
  });
});

describe('the split of ci.yml and browsers.yml (R12: a file stays under 450 lines)', () => {
  it('keeps each file under the hard limit and its jobs where they were announced', () => {
    for (const [file, text] of [['ci.yml', ci], ['browsers.yml', browsers]]) expect(text.split('\n').length, file).toBeLessThanOrEqual(450);
    expect(jobIds(ci)).toEqual(['check', 'e2e', 'stage1', 'secrets', 'evals', 'coverage']);
    expect(jobIds(browsers)).toEqual(['components', 'a11y-semantics', 'voice', 'fault', 'regression', 'head']);
  });
  it('has the same triggers and permissions, and a concurrency group of its own', () => {
    expect(block(browsers, 'on', 'permissions')).toBe(block(ci, 'on', 'permissions'));
    expect(block(browsers, 'permissions', 'concurrency')).toBe(block(ci, 'permissions', 'concurrency'));
    expect(ci).toContain('group: ci-${{ github.ref }}');
    expect(browsers).toContain('group: browsers-${{ github.ref }}'); // the same group would let the two workflows cancel each other
    expect(block(ci, 'on', 'permissions')).toMatch(/push:\n\s+branches: \[main\]\n\s+pull_request:/);
  });
  it('keeps the job names, so a required status check still matches', () => {
    const names = Object.fromEntries([ci, browsers].flatMap((t) => [...t.matchAll(/^ {2}([a-z0-9-]+):\n {4}name: (.+)$/gm)].map((m) => [m[1], m[2]])));
    expect(names).toEqual({
      check: 'check (Node 22)',
      e2e: expect.stringContaining('e2e'),
      stage1: 'stage 1 rehearsal (all sites)',
      secrets: 'secret scan (gitleaks, full history)',
      evals: expect.any(String),
      coverage: 'coverage floors (core, proxy)',
      components: 'components (${{ matrix.project }})',
      'a11y-semantics': 'a11y semantics (${{ matrix.project }})',
      voice: 'voice (${{ matrix.project }})',
      fault: expect.any(String),
      regression: 'regression snapshots (Chromium)',
      head: 'head pointer (Chromium, fake camera)',
    });
  });
  it('leaves the check job where the tools tests slice it: from check to e2e', () => {
    expect(ci.indexOf('\n  check:')).toBeGreaterThan(0);
    expect(ci.indexOf('\n  e2e:')).toBeGreaterThan(ci.indexOf('\n  check:'));
  });
});

describe('ci.yml jobs', () => {
  it('runs the fault matrix in Chromium after a site build', () => {
    const j = job('fault');
    expect(j).toContain('- run: npm run fault');
    expect(j).toContain('npx playwright install --with-deps chromium');
    expect(j.indexOf('npm run sites:build')).toBeGreaterThan(0);
    expect(j.indexOf('npm run sites:build')).toBeLessThan(j.indexOf('npm run fault'));
    expect(scripts.fault).toContain('--project=chromium');
  });
  it('runs the regression snapshots in Chromium after a site build, never rewriting them', () => {
    const j = job('regression');
    expect(j).toContain('- run: npm run regression');
    expect(j).toContain('npx playwright install --with-deps chromium');
    expect(j.indexOf('npm run sites:build')).toBeLessThan(j.indexOf('npm run regression'));
    expect(j).not.toContain('REGRESSION_UPDATE');
    expect(scripts.regression).toContain('--project=chromium');
  });
  it('scans the full history with gitleaks, redacted, from a hash-checked binary', () => {
    const j = job('secrets');
    expect(j).toContain('fetch-depth: 0');
    expect(j).toMatch(/GITLEAKS_SHA256: [0-9a-f]{64}/);
    expect(j).toContain('sha256sum --check');
    expect(j).toMatch(/gitleaks" git .*--redact/);
    expect(j).toContain('--config .gitleaks.toml');
    expect(j).toContain('--exit-code 1');
  });
  it('runs the speech, one-step, onboarding, i18n and concierge suites in the components legs, one engine each', () => {
    const j = job('components');
    for (const s of ['test:speech', 'test:one-step', 'test:onboarding', 'test:i18n', 'test:concierge']) {
      expect(j, s).toContain(`- run: npm run ${s} -- --project=${MATRIX}`);
    }
    expect(scripts['test:concierge']).toBe('playwright test -c tests/concierge/playwright.config.ts');
  });
  it('runs a11y semantics in three engines after a site build, and voice with its model fetched first', () => {
    const a = job('a11y-semantics');
    expect(a).toContain('matrix:\n        project: [chromium, firefox, webkit]');
    expect(a.indexOf('npm run sites:build')).toBeGreaterThan(0);
    expect(a.indexOf('npm run sites:build')).toBeLessThan(a.indexOf('npm run test:a11y-semantics'));
    expect(a).toContain(`npm run test:a11y-semantics -- --project=${MATRIX}`);
    const v = job('voice');
    expect(v).toContain('matrix:\n        project: [chromium, firefox, webkit]');
    const fetched = v.indexOf('fetch-models.mjs --feature voice');
    expect(fetched).toBeGreaterThan(0);
    expect(fetched).toBeLessThan(v.indexOf('npm run test:voice'));
    expect(v).toMatch(/fetch-models\.mjs --feature voice\n\s+if: \$\{\{ matrix\.project == 'chromium' \}\}/);
    expect(v).toContain(`npm run test:voice -- --project=${MATRIX}`);
  });
  it('runs the deploy configuration tests in the check job (node tests, no browser, no secret)', () => {
    expect(scripts['test:deploy']).toBe('node --test "deploy/test/*.test.mjs"');
    expect(job('check')).toContain('- run: npm run test:deploy');
  });
  it('runs the evals as their own job, apart from `npm test`', () => {
    expect(job('evals')).toContain('- run: npm run test:evals');
    expect(scripts.test).not.toMatch(/evals/);
    expect(scripts['test:tools']).not.toMatch(/evals/);
    expect(scripts['test:workspaces']).not.toMatch(/evals/);
  });
  it('runs the head pointer in Chromium, with its models fetched (and so failing loudly) first', () => {
    const j = job('head');
    const fetched = j.indexOf('fetch-models.mjs --feature head');
    expect(fetched).toBeGreaterThan(0);
    expect(fetched).toBeLessThan(j.indexOf('npm run test:head'));
    expect(j).toContain('npm run test:head -- --project=chromium');
  });
  it('runs the licence and evidence-page checks in the check job', () => {
    const j = job('check');
    expect(j).toContain('- run: npm run check:licenses');
    expect(j).toContain('- run: npm run conformance:data:check');
    expect(j).toContain('- run: npm run text-readability');
  });
  it('audits the shipped dependencies only, at high severity, without continue-on-error', () => {
    const j = job('check');
    expect(j).toContain('- run: npm audit --omit=dev --audit-level=high');
    expect(j).not.toMatch(/continue-on-error/);
  });
  it('runs the hygiene guards inside the check job and in `npm run check`', () => {
    expect(scripts['check:hygiene']).toBe(
      'node tools/check-hygiene.mjs && node tools/check-hygiene-privacy.mjs && node tools/check-thresholds.mjs && node tools/check-headers.mjs && node tools/check-filesize.mjs',
    );
    expect(scripts['check:headers']).toBe('node tools/check-headers.mjs');
    expect(scripts['check:filesize']).toBe('node tools/check-filesize.mjs');
    expect(scripts.check).toContain('npm run check:hygiene');
    expect(job('check')).toContain('- run: npm run check:hygiene');
  });
});

describe('nightly.yml', () => {
  it('runs perf on a schedule, never on a push or a pull request', () => {
    expect(nightly).toMatch(/^on:\n {2}schedule:/m);
    expect(nightly).not.toMatch(/^ {2}(push|pull_request):/m);
    expect(nightly).toContain('- run: npm run perf');
    expect(nightly).toMatch(/^permissions:\n {2}contents: read/m);
  });
  const nightlyJob = (name) => {
    const start = nightly.search(new RegExp(`^  ${name}:\\n`, 'm'));
    expect(start, `job ${name}`).toBeGreaterThanOrEqual(0);
    const rest = nightly.slice(start + 1);
    const next = rest.search(/\n {2}[a-z0-9-]+:\n|\n {2}# /);
    return next === -1 ? rest : rest.slice(0, next);
  };
  it('builds the sites before the perf run, so a stale bundle cannot turn every scenario red', () => {
    const j = nightlyJob('perf');
    expect(j.indexOf('npm run sites:build')).toBeGreaterThan(0);
    expect(j.indexOf('npm run sites:build')).toBeLessThan(j.indexOf('npm run perf'));
    expect(j).toContain('npx playwright install --with-deps chromium\n');
  });
  it('runs the perf audit in its own job, in three engines, after a site build', () => {
    const j = nightlyJob('perf-audit');
    expect(j).toContain('npx playwright install --with-deps chromium firefox webkit');
    expect(j.indexOf('npm run sites:build')).toBeGreaterThan(0);
    expect(j.indexOf('npm run sites:build')).toBeLessThan(j.indexOf('npm run perf:audit'));
    expect(j).toContain('- run: npm run perf:audit');
  });
  it('writes the results file into the job summary even when a budget failed, and never masks a red run', () => {
    for (const name of ['perf', 'perf-audit']) {
      const j = nightlyJob(name);
      expect(j, name).toMatch(/- name: Perf results in the job summary\n\s+if: \$\{\{ always\(\) \}\}\n\s+run: \|\n\s+f=\.cache\/conformance\/perf\.json/);
      expect(j, name).toContain('$GITHUB_STEP_SUMMARY');
    }
    expect(nightly.split('\n').filter((l) => !l.trim().startsWith('#')).join('\n')).not.toMatch(/continue-on-error/);
  });
  it('uploads the results file from both jobs with the approved action (v7.0.2, approved by Vishav 2026-12-22), even after a red run', () => {
    const PIN = 'actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7.0.2';
    expect(nightly.split(PIN).length - 1).toBe(2);
    expect(nightly.split('\n').filter((l) => /uses: actions\/upload-artifact/.test(l)).length).toBe(2);
    for (const [name, artifact] of [['perf', 'perf-results'], ['perf-audit', 'perf-audit-results']]) {
      const j = nightlyJob(name);
      expect(j, name).toMatch(/- name: Upload the perf results\n\s+if: \$\{\{ always\(\) \}\}\n\s+uses: actions\/upload-artifact@/);
      expect(j, name).toContain(`name: ${artifact}\n`);
      expect(j, name).toContain('path: .cache/conformance/perf.json');
      expect(j, name).toContain('include-hidden-files: true'); // .cache is a hidden folder, which the action skips by default
    }
  });
});

describe('coverage floors (docs/testing.md 13A, T-478)', () => {
  const core = read('packages/core/vitest.config.ts');
  const proxy = read('packages/proxy/vitest.config.ts');
  const pkg = JSON.parse(read('package.json'));
  it('are the documented numbers, so a quiet drop fails here', () => {
    const floors = { 'src/flow/**': 95, 'src/compile/invariants/**': 95, 'src/layout/solver*.ts': 90, 'src/text/placeholders*.ts': 95, 'src/input/**': 80 };
    for (const [glob, lines] of Object.entries(floors)) expect(core, glob).toContain(`'${glob}': { lines: ${lines} }`);
    expect(core.match(/lines: \d+/g)).toHaveLength(Object.keys(floors).length);
    expect(proxy).toContain('thresholds: { lines: 85 }');
    for (const text of [core, proxy]) expect(text).toContain("provider: 'v8'");
  });
  it('run from `npm run test:coverage` in the workspaces and in a CI job of their own, apart from `npm test`', () => {
    expect(scripts['test:coverage']).toBe('npm run test:coverage --workspaces --if-present');
    for (const w of ['core', 'proxy']) expect(JSON.parse(read(`packages/${w}/package.json`)).scripts['test:coverage']).toBe('vitest run --passWithNoTests --coverage');
    expect(job('coverage')).toContain('- run: npm run test:coverage');
    expect(scripts.test).not.toMatch(/coverage/);
  });
  it('use the provider at the exact version of vitest (it takes vitest as an exact peer), both pinned', () => {
    expect(pkg.devDependencies['@vitest/coverage-v8']).toBe('4.1.12');
    expect(pkg.devDependencies.vitest).toBe('4.1.12');
  });
});

describe('the reused audit frame specs (NEW-12) in every engine', () => {
  it('are matched by the audit config for chromium, firefox and webkit, and run in each components leg', () => {
    const config = read('packages/core/test/audit/playwright.config.ts');
    expect(config).toContain("testMatch: '**/*.pw.ts'");
    for (const engine of ['chromium', 'firefox', 'webkit']) expect(config).toContain(`name: '${engine}'`);
    expect(read('packages/core/test/audit/reuse.pw.ts')).toContain("from '@playwright/test'");
    expect(scripts['test:audit']).toBe('playwright test -c packages/core/test/audit/playwright.config.ts');
    expect(job('components')).toContain(`- run: npm run test:audit -- --project=${MATRIX}`);
    expect(browsers).toMatch(/matrix:\n\s+project: \[chromium, firefox, webkit\]/);
  });
});

// The proxy and deploy test folders, the runtime hash file, and exactly one more file: the vendored examples' hash map (a file there is
// named enter-key.js, which trips the generic rule). The last alternative is the whole path and ends the pattern: no folder or wildcard under sites/ matches.
const ALLOWED_PATH = /^\^(packages\/proxy\/test\/|deploy\/test\/|tools\/runtime-integrity|sites\/examples\/MANIFEST\\\.json\$$)/;

describe('.gitleaks.toml', () => {
  const toml = read('.gitleaks.toml');
  const code = toml.split('\n').filter((l) => !l.trim().startsWith('#')).join('\n');
  const blocks = code.split('[[allowlists]]').slice(1);

  it('extends the default rules', () => {
    expect(code).toMatch(/^\s*useDefault\s*=\s*true/m);
  });
  it('allows only the generic key rule, only on anchored paths, and never a whole folder tree of source', () => {
    expect(blocks.length).toBeGreaterThan(0);
    for (const block of blocks) {
      expect(block).toMatch(/targetRules\s*=\s*\["generic-api-key"\]/);
      const paths = [...block.matchAll(/'''([^']*)'''/g)].map((m) => m[1]);
      expect(paths.length).toBeGreaterThan(0);
      for (const p of paths) expect(p, p).toMatch(ALLOWED_PATH);
    }
  });
  it('has no global allowlist, regex or stopword that would hide a real key everywhere', () => {
    expect(code).not.toMatch(/^\s*\[allowlist\]/m);
    expect(code).not.toMatch(/^\s*(regexes|stopwords|commits)\s*=/m);
  });
});
