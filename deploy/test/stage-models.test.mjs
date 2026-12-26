// NEW-36 follow-up: deploy/stage.mjs refuses a site whose locked model files are missing or wrong (the same check as
// `node tools/fetch-models.mjs --check`, tools/lib/models-lock.mjs). Run: node --test deploy/test/stage-models.test.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { siteModelProblems } from '../../tools/lib/models-lock.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const sha = (b) => createHash('sha256').update(b).digest('hex');
const A = Buffer.from('model bytes A');
const URL_IN_LOCK = 'https://models.example.invalid/secret-looking-path/a.bin';
const lock = (sites) => ({ features: { f1: { sites, into: 'shapeshift/models', files: [{ path: 'a.bin', url: URL_IN_LOCK, bytes: A.length, sha256: sha(A) }] } } });

const dirs = [];
after(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));
/** A temp sites folder with `copy` (a Buffer or undefined) as taxi's model file. */
function sitesWith(copy) {
  const dir = mkdtempSync(join(tmpdir(), 'ss-stage-models-'));
  dirs.push(dir);
  if (copy !== undefined) {
    mkdirSync(join(dir, 'taxi/shapeshift/models'), { recursive: true });
    writeFileSync(join(dir, 'taxi/shapeshift/models/a.bin'), copy);
  }
  return dir;
}

describe('siteModelProblems', () => {
  it('is empty when every locked file is there and intact', () => assert.deepEqual(siteModelProblems(lock(['taxi']), sitesWith(A), 'taxi'), []));

  it('names the path and the reason for a missing, a short and a wrong file; never the URL', () => {
    assert.deepEqual(siteModelProblems(lock(['taxi']), sitesWith(undefined), 'taxi'), ['sites/taxi/shapeshift/models/a.bin missing']);
    assert.deepEqual(siteModelProblems(lock(['taxi']), sitesWith(Buffer.from('x')), 'taxi'), [`sites/taxi/shapeshift/models/a.bin is 1 bytes, the lock says ${A.length}`]);
    assert.deepEqual(siteModelProblems(lock(['taxi']), sitesWith(Buffer.from('model bytes B')), 'taxi'), ['sites/taxi/shapeshift/models/a.bin has the wrong SHA-256']);
    assert.ok(!siteModelProblems(lock(['taxi']), sitesWith(undefined), 'taxi').join('\n').includes('example.invalid'));
  });

  it('asks only for a site the feature lists', () => assert.deepEqual(siteModelProblems(lock(['hotel']), sitesWith(undefined), 'taxi'), []));
});

describe('deploy/stage.mjs', () => {
  const stage = readFileSync(join(root, 'deploy', 'stage.mjs'), 'utf8');

  it('refuses a site with a missing model file: exit 1, the path on stderr, nothing copied first', () => {
    const dir = sitesWith(undefined);
    const lockFile = join(dir, 'lock.json');
    writeFileSync(lockFile, JSON.stringify(lock(['taxi'])));
    const r = spawnSync(process.execPath, [join(root, 'deploy', 'stage.mjs'), 'taxi'], { encoding: 'utf8', env: { ...process.env, SHAPESHIFT_MODELS_LOCK: lockFile } });
    assert.equal(r.status, 1);
    // The lock is the test's, but the sites folder is the real one: the real taxi has no a.bin, whatever else is or is not built.
    assert.match(r.stderr, /taxi: NOT READY/);
    assert.match(r.stderr, /sites\/taxi\/shapeshift\/models\/a\.bin missing\. Run npm run models:fetch/);
    assert.ok(!(r.stdout + r.stderr).includes('example.invalid'), 'no URL is printed');
  });

  it('checks the files before it copies anything, in the same list as the NEW-22 problems', () => {
    assert.match(stage, /siteModelProblems\(lock, join\(ROOT, 'sites'\), site\)/);
    assert.ok(stage.indexOf('siteModelProblems(lock') < stage.indexOf('return { problems, files: [] }'), 'a problem returns early');
    assert.ok(stage.indexOf('siteModelProblems(lock') < stage.indexOf('const out = outDir(site)'), 'checked before the copy');
    assert.ok(stage.indexOf('liveBundleProblems(existsSync') < stage.indexOf('siteModelProblems(lock'), 'beside the build-info check, one early return');
  });

  it('the lock lists taxi for the head and the voice features, and deploy.yml fetches the files before it stages', () => {
    const real = JSON.parse(readFileSync(join(root, 'tools', 'models.lock.json'), 'utf8'));
    for (const name of ['head', 'voice']) assert.ok(real.features[name].sites.includes('taxi'), `${name} lists taxi`);
    const yml = readFileSync(join(root, '.github', 'workflows', 'deploy.yml'), 'utf8');
    assert.ok(yml.indexOf('npm run models:fetch') > yml.indexOf('npm run sites:build'), 'after the site build');
    assert.ok(yml.indexOf('npm run models:fetch') < yml.indexOf('node deploy/stage.mjs'), 'before the staging');
  });
});
