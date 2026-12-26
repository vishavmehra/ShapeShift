// Tests deploy/stage1-checks.mjs: the pure rules, then the full public-side run against each real site folder served locally with its own _headers.
// Run: node --test deploy/test/*.test.mjs
import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { acaoPaths, assistantScript, challengeProblem, cspProblems, networkProblems, runStage1Public } from '../stage1-checks.mjs';
import { ROOT, serveSite } from './static-server.mjs';

const GOOD_CSP = "default-src 'self'; script-src 'self'; frame-ancestors 'none'; require-trusted-types-for 'script'; trusted-types agentify-website ss-head";

describe('stage 1 pure rules', () => {
  it('acaoPaths lists only the rules that set ACAO', () => {
    const text = '/\n  X-Frame-Options: DENY\n/a.json\n  Access-Control-Allow-Origin: *\n/b.json\n  access-control-allow-origin: *\n';
    assert.deepEqual(acaoPaths(text), ['/a.json', '/b.json']);
  });
  it('cspProblems accepts a Trusted Types policy and names each missing piece', () => {
    assert.deepEqual(cspProblems(GOOD_CSP), []);
    assert.deepEqual(cspProblems(''), ['no Content-Security-Policy header']);
    const bare = cspProblems("default-src 'self'; script-src 'self' 'unsafe-eval'");
    assert.equal(bare.length, 4);
    assert.ok(cspProblems(GOOD_CSP.replace('agentify-website ', '')).some((p) => /agentify-website/.test(p)));
    assert.ok(cspProblems(GOOD_CSP.replace("require-trusted-types-for 'script'; ", '')).some((p) => /require-trusted-types-for/.test(p)));
  });
  it('challengeProblem sees the cf-mitigated header and the challenge titles, not a normal page', () => {
    const h = (o = {}) => new Headers(o);
    assert.equal(challengeProblem(h(), '<html><title>Seabreeze Hotel</title>'), '');
    assert.match(challengeProblem(h({ 'cf-mitigated': 'challenge' }), ''), /cf-mitigated/);
    assert.match(challengeProblem(h(), '<title>Just a moment...</title>'), /Just a moment/);
    assert.match(challengeProblem(h(), '<TITLE> Attention Required! | Cloudflare</TITLE>'), /Attention Required/);
  });
  it('networkProblems wants a model, tools and the front man', () => {
    const net = { llm_config: { model_name: 'ss-concierge' }, tools: [{ name: 'front' }] };
    assert.deepEqual(networkProblems(net, 'front'), []);
    assert.deepEqual(networkProblems(net, 'other'), ['front man other is not a tool']);
    assert.equal(networkProblems({ tools: [] }, 'front').length, 3);
    assert.deepEqual(networkProblems([], 'front'), ['not a JSON object']);
  });
  it('assistantScript needs the #agent-app mount and a module assistant.js', () => {
    assert.equal(assistantScript('<div id="agent-app"></div><script type="module" src="js/assistant.js"></script>'), 'js/assistant.js');
    assert.equal(assistantScript('<script type="module" src="js/assistant.js"></script>'), '');
    assert.equal(assistantScript('<div id="agent-app"></div>'), '');
  });
});

/** The headers without `name` (the _headers reader returns lowercase names). */
const without = (headers, name) => Object.fromEntries(Object.entries(headers).filter(([k]) => k.toLowerCase() !== name));

const servers = [];
after(() => Promise.all(servers.map((s) => s.close())));

/** Runs the public-side checks against a served copy of `site`; returns the failed check names (empty = all passed). */
async function failures(site, tweak) {
  const s = await serveSite(site, tweak);
  servers.push(s);
  const failed = [];
  await runStage1Public({ base: s.base, site, root: ROOT, result: (ok, name) => ok || failed.push(name) });
  return failed;
}

describe('stage 1 public side, against the real site folders', () => {
  for (const site of ['hotel', 'taxi', 'steward']) {
    it(`${site}: every check passes on the shipped files`, async () => {
      assert.deepEqual(await failures(site), []);
    });
  }

  it('fails when a public file loses its ACAO header', async () => {
    const failed = await failures('hotel', (a) => {
      if (a.path !== '/links.json') return a;
      return { ...a, headers: without(a.headers, 'access-control-allow-origin') };
    });
    assert.deepEqual(failed, ['stage 1: every public file answers 200 with Access-Control-Allow-Origin: *']);
  });

  it('fails when the home page has no Trusted Types CSP', async () => {
    const failed = await failures('hotel', (a) => {
      if (a.path !== '/') return a;
      return { ...a, headers: without(a.headers, 'content-security-policy') };
    });
    assert.equal(failed.length, 1);
    assert.match(failed[0], /CSP enforces Trusted Types/);
  });

  it('fails behind a Cloudflare bot challenge page', async () => {
    const failed = await failures('hotel', (a) =>
      a.path === '/' ? { ...a, status: 403, headers: { 'cf-mitigated': 'challenge' }, body: Buffer.from('<title>Just a moment...</title>') } : a);
    assert.ok(failed.some((n) => /no Cloudflare bot challenge/.test(n)));
  });

  it('fails when the network file is not a conforming network or the runtime file changed', async () => {
    const failed = await failures('hotel', (a) => {
      if (a.path === '/seabreeze_hotel.network.json') return { ...a, body: Buffer.from('{"tools":[]}') };
      if (a.path === '/runtime/engine.js') return { ...a, body: Buffer.from('//x') };
      return a;
    });
    assert.ok(failed.some((n) => /conforming \.json network/.test(n)));
    assert.ok(failed.some((n) => /runtime\/engine\.js/.test(n)));
  });
});
