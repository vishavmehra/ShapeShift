// Checks deploy/pages/*.toml against wrangler's own config reader and the proxy's own parseConfig, and the deploy helpers.
// Run: node --test deploy/test/*.test.mjs  (needs `npm ci`; uses wrangler and esbuild, both already devDependencies).
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';
import { unstable_readConfig } from 'wrangler';
import { prodOrigins } from '../../tools/lib/dev-origins.mjs';
import { listSites } from '../../tools/lib/sites.mjs';
import { DEV_ORIGIN, expectedHeaders, isRuntimeFile, parseHeaders, urlPath } from '../lib.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const sites = listSites(join(ROOT, 'sites'));
const read1 = (site, env = 'production') => unstable_readConfig({ config: join(ROOT, 'deploy/pages', `${site}.toml`), env }, {});

// The proxy's own validator, compiled from source (no new dependency: esbuild is a root devDependency).
const code = buildSync({ entryPoints: [join(ROOT, 'packages/proxy/src/config-parse.ts')], bundle: true, format: 'esm', write: false, logLevel: 'silent' }).outputFiles[0].text;
const { parseConfig } = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
const plain = (v) => JSON.parse(JSON.stringify(v)); // wrangler's TOML reader returns null-prototype objects
const rand = (n) => randomBytes(n).toString('base64');
const secrets = () => ({ SS_SID_SECRET: rand(32), SS_IP_SALT: rand(16), SS_RELAY_SECRET: rand(32), NEBIUS_API_KEY: rand(24), ANTHROPIC_API_KEY: rand(24) });

describe('deploy/pages/<site>.toml', () => {
  it('exists for every site, and for no other', () => {
    for (const site of sites) assert.doesNotThrow(() => read(`deploy/pages/${site}.toml`), site);
    assert.deepEqual(sites, ['hotel', 'steward', 'taxi']);
  });

  for (const site of sites) {
    describe(site, () => {
      const text = read(`deploy/pages/${site}.toml`);
      const prod = read1(site);

      it('names its own Pages project and uploads ./site', () => {
        assert.equal(/^name = "(.+)"$/m.exec(text)?.[1], `shapeshift-${site}`);
        assert.match(prod.pages_build_output_dir.replaceAll('\\', '/'), /\/site$/);
      });
      it('holds three plain variables and no secret', () => {
        assert.deepEqual(Object.keys(prod.vars).sort(), ['SS_ALIAS_MAP', 'SS_ENV', 'SS_SITE_ORIGINS']);
        assert.equal(prod.vars.SS_ENV, 'production');
        assert.doesNotMatch(text, /(API_KEY|_SECRET|_SALT|_TOKEN)\s*=/);
      });
      it('lists its own production origin from peers.json, https only', () => {
        const origins = prod.vars.SS_SITE_ORIGINS.split(',');
        assert.ok(origins.includes(prodOrigins(ROOT)[site]), `${site} origin missing`);
        assert.ok(origins.every((o) => o.startsWith('https://') && !DEV_ORIGIN.test(o)));
      });
      it('binds LIMITER to the ss-limiter Worker in production and to nothing in preview', () => {
        assert.deepEqual(plain(prod.durable_objects.bindings), [{ name: 'LIMITER', class_name: 'Limiter', script_name: 'ss-limiter' }]);
        const preview = read1(site, 'preview');
        assert.deepEqual(plain(preview.durable_objects.bindings), []);
        assert.deepEqual(plain(preview.vars), {});
      });
      it('is accepted by the proxy with the secrets set by name, and refused without them (positive and negative)', () => {
        const ok = parseConfig({ ...prod.vars, ...secrets() });
        assert.equal(ok.ok, true, JSON.stringify(ok));
        assert.equal(ok.cfg.env, 'production');
        const concierge = ok.cfg.aliases.get('ss-concierge'); // NEW-18: Nebius first, Claude Sonnet 5.5 the only fallback
        assert.equal(concierge.provider, 'nebius');
        assert.deepEqual(concierge.fallbacks.map((l) => l.provider), ['anthropic']);
        assert.equal(concierge.fallbacks[0].model, 'claude-sonnet-5-5');
        assert.notEqual(ok.cfg.relaySecret, null);
        assert.ok(ok.cfg.origins.has(prodOrigins(ROOT)[site]));
        const bare = parseConfig({ ...prod.vars });
        assert.equal(bare.ok, false);
        assert.ok(['SS_SID_SECRET', 'SS_IP_SALT'].every((n) => bare.missing.includes(n)));
        assert.equal(parseConfig({ ...prod.vars, ...secrets(), SS_MOCK_PROVIDER: 'true' }).ok, false); // a mock never runs in production
      });
    });
  }

  it('keeps one alias map and one compatibility date across the three projects and the proxy', () => {
    const maps = new Set(sites.map((s) => read1(s).vars.SS_ALIAS_MAP));
    assert.equal(maps.size, 1);
    const dates = new Set([...sites.map((s) => read1(s).compatibility_date), /compatibility_date = "(.+)"/.exec(read('packages/proxy/wrangler.toml'))[1]]);
    assert.equal(dates.size, 1);
  });
  it('only the hotel (the relay target) lists the listing origin', () => {
    const listing = (s) => read1(s).vars.SS_SITE_ORIGINS.includes('vercel.app');
    assert.deepEqual(sites.filter(listing), ['hotel']);
  });
  it('points at a limiter Worker that exists and exports that class', () => {
    const limiter = read('packages/proxy/wrangler.limiter.toml');
    assert.equal(/^name = "(.+)"$/m.exec(limiter)[1], 'ss-limiter');
    assert.match(limiter, /new_sqlite_classes = \["Limiter"\]/);
    assert.match(read('packages/proxy/src/limiter-worker.ts'), /export \{ Limiter \}/);
  });
});

describe('the relay and the proxy agree', () => {
  const route = read('deploy/listing/app/api/llm/v1/[...path]/route.ts');
  it('on the two header names', () => {
    const proxy = /RELAY_HEADERS = \{ secret: '([^']+)', ip: '([^']+)' \}/.exec(read('packages/proxy/src/config.ts'));
    const relay = /RELAY = \{ secret: '([^']+)', ip: '([^']+)' \}/.exec(route);
    assert.ok(proxy && relay);
    assert.deepEqual(relay.slice(1), proxy.slice(1));
  });
  it('on the cookie name and the two routes', () => {
    assert.equal(/SESSION_COOKIE = '([^']+)'/.exec(route)[1], /COOKIE_NAME = '([^']+)'/.exec(read('packages/proxy/src/config.ts'))[1]);
    for (const r of ['chat/completions', 'session']) assert.ok(read('packages/proxy/functions/llm/v1/' + r + '.ts'), r);
  });
});

describe('deploy/lib.mjs', () => {
  const rules = parseHeaders('# c\n/\n  A: 1\n/room*\n  A: 2\n  B: 3\n/agent-manifest.json\n  Access-Control-Allow-Origin: *\n/x/:id\n  C: 4\n');
  it('matches splats and placeholders and joins a header set twice', () => {
    assert.equal(expectedHeaders(rules, '/').get('a'), '1');
    assert.equal(expectedHeaders(rules, '/rooms').get('a'), '2');
    assert.equal(expectedHeaders(rules, '/room-budget').get('b'), '3');
    assert.equal(expectedHeaders(rules, '/agent-manifest.json').get('access-control-allow-origin'), '*');
    assert.equal(expectedHeaders(rules, '/x/7').get('c'), '4');
    assert.equal(expectedHeaders(rules, '/x/7/8').size, 0);
    assert.equal(expectedHeaders(parseHeaders('/a*\n  H: 1\n/ab*\n  H: 2\n'), '/abc').get('h'), '1, 2');
  });
  it('maps files to the URL Pages serves', () => {
    assert.equal(urlPath('index.html'), '/');
    assert.equal(urlPath('attest/report/index.html'), '/attest/report/');
    assert.equal(urlPath('rooms.html'), '/rooms');
    assert.equal(urlPath('data/peers.json'), '/data/peers.json');
  });
  it('flags a development origin outside the pinned runtime only', () => {
    for (const bad of ['http://localhost:8881', 'x 127.0.0.1 y', 'http://0.0.0.0', 'http://[::1]:80']) assert.match(bad, DEV_ORIGIN);
    assert.doesNotMatch('https://shapeshift-hotel.pages.dev', DEV_ORIGIN);
    assert.equal(isRuntimeFile('runtime/byok.js'), true);
    assert.equal(isRuntimeFile('js/runtime/x.js'), false);
  });
  it('reads the real hotel _headers: every page has one CSP', () => {
    const real = parseHeaders(read('sites/hotel/_headers'));
    for (const page of ['/', '/rooms', '/room-seaview', '/book', '/review', '/confirmation', '/find-booking']) {
      assert.match(expectedHeaders(real, page).get('content-security-policy') ?? '', /^default-src 'self'/, page);
    }
    assert.equal(expectedHeaders(real, '/agent-manifest.json').get('access-control-allow-origin'), '*');
  });
});
