// Tests deploy/check-deployed-integrity.mjs against a local server (no network, no deploy). Run: node --test deploy/test/*.test.mjs
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { checkDeployedRuntime, loadPin } from '../check-deployed-integrity.mjs';
import { ROOT, serveSite } from './static-server.mjs';

const files = loadPin();
const names = Object.keys(files);
// Async on purpose: the test server lives in this process, so a blocking spawnSync would starve it.
const cli = (...args) =>
  new Promise((done) =>
    execFile(process.execPath, [join(ROOT, 'deploy', 'check-deployed-integrity.mjs'), ...args], { encoding: 'utf8', timeout: 60_000 }, (err, stdout) =>
      done({ status: err ? (err.code ?? 1) : 0, stdout }),
    ),
  );
const servers = [];
const start = async (tweak) => {
  const s = await serveSite('hotel', tweak);
  servers.push(s);
  return s;
};
after(() => Promise.all(servers.map((s) => s.close())));

describe('check-deployed-integrity', () => {
  it('passes when every pinned runtime file is served with the pinned bytes', async () => {
    const { base } = await start();
    const out = await checkDeployedRuntime(base, files);
    assert.deepEqual(out.problems, []);
    assert.equal(out.matched, names.length);
  });

  it('flags a changed file (an injected script) by name, and only that file', async () => {
    const { base } = await start((a) => (a.path === '/runtime/engine.js' ? { ...a, body: Buffer.concat([a.body, Buffer.from('\n;/* injected */')]) } : a));
    const out = await checkDeployedRuntime(base, files);
    assert.equal(out.problems.length, 1);
    assert.match(out.problems[0], /^CHANGED runtime\/engine\.js /);
    assert.equal(out.matched, names.length - 1);
  });

  it('flags a missing file, a redirect and an unreachable origin', async () => {
    const { base } = await start((a) => {
      if (a.path === '/runtime/ui.js') return { ...a, status: 404, body: Buffer.from('no') };
      if (a.path === '/runtime/trace.js') return { ...a, status: 302, headers: { Location: 'https://elsewhere.example/trace.js' } };
      return a;
    });
    const out = await checkDeployedRuntime(base, files);
    assert.deepEqual(out.problems.map((p) => p.split(' ').slice(0, 2).join(' ')), ['MISSING runtime/trace.js', 'MISSING runtime/ui.js']);
    const down = await checkDeployedRuntime('http://127.0.0.1:1', { 'ui.js': files['ui.js'] });
    assert.match(down.problems[0] ?? '', /^UNREACHABLE runtime\/ui\.js/);
  });

  it('refuses an empty or malformed pin', () => {
    assert.throws(() => loadPin(join(ROOT, 'package.json')), /no usable files map/);
  });

  it('CLI: exit 0 on a clean origin, 1 on a tampered one, 2 on a plain-http remote or no base', async () => {
    const ok = await start();
    assert.equal((await cli('hotel', '--base', ok.base)).status, 0);
    const bad = await start((a) => (a.path === '/runtime/ui.js' ? { ...a, body: Buffer.from('x') } : a));
    const run = await cli('hotel', '--base', bad.base);
    assert.equal(run.status, 1);
    assert.match(run.stdout, /FAIL CHANGED runtime\/ui\.js/);
    assert.equal((await cli('hotel', '--base', 'http://example.com')).status, 2);
    assert.equal((await cli()).status, 2);
  });
});
