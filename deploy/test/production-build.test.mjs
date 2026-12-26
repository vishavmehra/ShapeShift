// NEW-22 (gaps T-466, T-471, T-445) and T-262: what goes live is a production build with ?ss_fault off, and only signed plans go live.
// The engine bundle is gitignored and minified, so the build writes a record beside it (tools/lib/build-env.mjs: build-info.json) and the
// deploy path reads that record instead of guessing from the code: deploy/stage.mjs, tools/check-production-build.mjs, deploy.yml.
// Run: node --test deploy/test/production-build.test.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { BUILD_INFO_FILE, BuildEnvError, buildEnv, buildInfoOf, liveBundleProblems } from '../../tools/lib/build-env.mjs';
import { ROOT } from './static-server.mjs';

const read = (rel) => readFileSync(join(ROOT, rel), 'utf8').replaceAll('\r\n', '\n');
const record = (over = {}) => JSON.stringify({ v: 1, env: 'production', allowFaults: false, debug: false, ...over });
const scratch = [];
after(() => scratch.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

describe('the build record says whether a bundle may go live', () => {
  it('accepts a production build with faults off, and nothing else', () => {
    assert.deepEqual(liveBundleProblems(record()), []);
    assert.equal(liveBundleProblems(record({ env: 'local' })).length, 1);
    assert.equal(liveBundleProblems(record({ env: 'preview' })).length, 1);
    assert.equal(liveBundleProblems(record({ allowFaults: true })).length, 1);
    assert.equal(liveBundleProblems(record({ env: 'local', allowFaults: true })).length, 2);
    assert.match(liveBundleProblems(record({ debug: true }))[0], /\?ss_debug panel/);
    assert.equal(liveBundleProblems(record({ debug: undefined })).length, 1, 'a record that does not say the panel is out is not one');
    assert.equal(liveBundleProblems(record({ env: 'preview', allowFaults: true, debug: true })).length, 3);
    assert.equal(liveBundleProblems(record({ allowFaults: undefined })).length, 1, 'a record that does not say faults are off is not one');
  });

  it('refuses a missing, unreadable or foreign record (fail closed)', () => {
    assert.match(liveBundleProblems(undefined)[0], /missing/);
    assert.match(liveBundleProblems('{ not json')[0], /not valid JSON/);
    for (const text of ['null', '[]', '"production"', '{}', record({ v: 2 })]) assert.match(liveBundleProblems(text)[0], /version 1/, text);
  });

  it('never echoes a value it does not know (the file is data, not trusted text)', () => {
    const odd = liveBundleProblems(record({ env: 'sk-not-a-name-but-a-secret-looking-value' })).join(' ');
    assert.doesNotMatch(odd, /sk-not-a-name/);
    assert.match(odd, /unknown/);
  });

  it('the writer and the reader agree: only a real production build makes an acceptable record', () => {
    const by = (env) => liveBundleProblems(JSON.stringify(buildInfoOf(buildEnv(env))));
    assert.ok(by({}).length > 0, 'the default build is local, with faults allowed');
    assert.ok(by({ SS_ENV: 'local' }).length > 0);
    assert.ok(by({ SS_ENV: 'preview' }).length > 0);
    assert.deepEqual(by({ SS_ENV: 'production' }), []);
    assert.deepEqual(by({ SS_ENV: 'production', SS_ALLOW_FAULTS: 'false' }), []);
    // A production record with faults on cannot be written at all: the build stops first.
    assert.throws(() => buildEnv({ SS_ENV: 'production', SS_ALLOW_FAULTS: 'true' }), BuildEnvError);
    assert.deepEqual(buildInfoOf(buildEnv({ SS_ENV: 'production' })), { v: 1, env: 'production', allowFaults: false, debug: false });
    assert.ok(by({ SS_ENV: 'preview', SS_ALLOW_FAULTS: 'false', SS_DEBUG: '1' }).length > 0, 'a preview build with the panel in is not live');
  });
});

describe('npm run check:production-build', () => {
  const run = (info) => {
    const sites = mkdtempSync(join(tmpdir(), 'ss-prod-'));
    scratch.push(sites);
    mkdirSync(join(sites, 'a', 'shapeshift'), { recursive: true });
    writeFileSync(join(sites, 'a', 'agent-manifest.json'), '{}');
    if (info !== undefined) writeFileSync(join(sites, 'a', 'shapeshift', BUILD_INFO_FILE), info);
    const r = spawnSync(process.execPath, [join(ROOT, 'tools', 'check-production-build.mjs')], { encoding: 'utf8', env: { ...process.env, SHAPESHIFT_SITES_DIR: sites } });
    return { code: r.status, out: `${r.stdout}${r.stderr}` };
  };

  it('passes a production build and fails a local one, a missing record and an empty sites folder', () => {
    const ok = run(record());
    assert.equal(ok.code, 0, ok.out);
    assert.match(ok.out, /ok {3}sites\/a: production build, faults off/);
    const local = run(record({ env: 'local', allowFaults: true }));
    assert.equal(local.code, 1);
    assert.match(local.out, /not production/);
    assert.match(local.out, /SS_ENV=production npm run sites:build/);
    assert.equal(run(undefined).code, 1);
    const none = mkdtempSync(join(tmpdir(), 'ss-prod-'));
    scratch.push(none);
    const r = spawnSync(process.execPath, [join(ROOT, 'tools', 'check-production-build.mjs')], { encoding: 'utf8', env: { ...process.env, SHAPESHIFT_SITES_DIR: none } });
    assert.equal(r.status, 1);
  });

  it('is a root script, and not part of npm run check (a local build must still pass check)', () => {
    const scripts = JSON.parse(read('package.json')).scripts;
    assert.equal(scripts['check:production-build'], 'node tools/check-production-build.mjs');
    assert.doesNotMatch(scripts.check, /production-build/);
    assert.doesNotMatch(scripts['check:hygiene'], /production-build/);
  });
});

describe('the build and the deploy path use the record', () => {
  it('build-core writes it after the bundle, sites:build copies it, and it is gitignored like the bundle', () => {
    const core = read('tools/build-core.mjs');
    assert.match(core, /writeFileSync\(join\(dist, BUILD_INFO_FILE\), .*buildInfoOf\(env\)/);
    assert.ok(core.indexOf('writeFileSync(join(dist, BUILD_INFO_FILE)') > core.indexOf("outfile: join(dist, 'shapeshift.css')"), 'written after both bundles worked');
    assert.match(read('tools/sites-build.mjs'), /\[join\(dist, BUILD_INFO_FILE\), BUILD_INFO_FILE\]/);
    assert.match(read('.gitignore'), /^\/sites\/\*\/shapeshift\/build-info\.json$/m);
  });

  it('deploy/stage.mjs stops a staging when the record is missing or not production, before it copies anything', () => {
    const stage = read('deploy/stage.mjs');
    assert.match(stage, /liveBundleProblems\(existsSync\(info\) \? readFileSync\(info, 'utf8'\) : undefined\)/);
    assert.ok(stage.indexOf('liveBundleProblems(existsSync') < stage.indexOf('const out = outDir(site)'), 'checked before the copy');
    assert.ok(stage.indexOf('liveBundleProblems(existsSync') < stage.indexOf('return { problems, files: [] }'), 'a problem returns early');
  });

  it('deploy.yml builds with SS_ENV=production, checks the record right after the build, and builds before it stages', () => {
    const code = read('.github/workflows/deploy.yml').split('\n').filter((l) => !l.trimStart().startsWith('#')).join('\n');
    assert.match(code, /^ {6}SS_ENV: production$/m);
    const at = (needle) => code.indexOf(needle);
    assert.ok(at('run: npm run sites:build') > 0 && at('npm run check:production-build') > at('run: npm run sites:build'));
    assert.ok(at('npm run check:production-build') < at('node deploy/stage.mjs'), 'the record is checked before anything is staged or deployed');
    assert.ok(at('npm run check:production-build') < at('wrangler.js deploy'), 'and before the limiter Worker is deployed');
  });

  it('the final pass builds local for the browser suites and ends with a production build and the check', () => {
    const r = spawnSync(process.execPath, [join(ROOT, 'tools', 'final-pass.mjs'), '--dry'], { encoding: 'utf8', cwd: ROOT });
    assert.equal(r.status, 0, r.stderr);
    const rows = r.stdout.trim().split('\n').map((l) => l.trim().split(/\s+/));
    const ids = rows.map((cols) => cols[1]);
    assert.deepEqual(ids.slice(-2), ['sites-build-production', 'check:production-build'], 'the closing steps are the last two');
    assert.equal(rows.at(-2)[0], 'z-close');
    assert.ok(ids.indexOf('sites-build') >= 0 && ids.indexOf('sites-build') < ids.indexOf('sites-build-production'));
    const source = read('tools/final-pass.mjs');
    assert.match(source, /npm\('sites:build', \{ env: \{ SS_ENV: 'local', SS_DEBUG: '1' \} \}\)/, 'the test build ignores an SS_ENV the shell exports and has the debug panel');
    assert.match(source, /npm\('sites:build', \{ env: \{ SS_ENV: 'production', SS_DEBUG: '' \} \}\)/, 'the closing build clears an exported SS_DEBUG');
  });
});

describe('T-262: signed plans only (hotel), a step of deploy.yml', () => {
  const code = read('.github/workflows/deploy.yml').split('\n').filter((l) => !l.trimStart().startsWith('#')).join('\n');
  const at = (needle) => code.indexOf(needle);

  it('runs `verify` over sites/hotel after the bundle checks and before anything is deployed', () => {
    assert.match(code, /node packages\/cli\/dist\/index\.js verify "\$site"/);
    assert.match(code, /for site in sites\/hotel; do /);
    assert.ok(at('index.js verify') > at('npm run check:static:dist'));
    assert.ok(at('index.js verify') < at('wrangler.js deploy'), 'before the limiter Worker');
    assert.ok(at('index.js verify') < at('node deploy/stage.mjs'), 'before the Pages deploy');
    assert.match(code, /npm run build -w @shapeshift\/cli\n\s+for site in/, 'the CLI is built first');
  });

  it('runs for the hotel or for all, fails the job on a bad record, and is not skipped by an escape hatch', () => {
    assert.match(code, /if: \$\{\{ inputs\.site == 'all' \|\| inputs\.site == 'hotel' \}\}\n\s+run: \|\n\s+npm run build -w @shapeshift\/cli/);
    const step = code.slice(at('Signed plans only'), at('Deploy configuration tests'));
    assert.doesNotMatch(step, /continue-on-error|\|\| true|\|\| exit 0/);
    assert.doesNotMatch(step, /taxi|steward/, 'the taxi joins the loop only once it is audited and signed');
  });
});
