// T-834: the Otari preflight judge and runner, with a stubbed fetch (no network). Run: node --test deploy/test/*.test.mjs
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { PATHS, ROUTERS, judgePreflight, productionOrigins, run } from '../check-otari-cors.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const ORIGIN = 'https://shapeshift-hotel.pages.dev';
const good = (extra = {}) => ({
  status: 204,
  headers: new Headers({
    'Access-Control-Allow-Origin': ORIGIN, 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type', ...extra,
  }),
});

describe('judgePreflight', () => {
  it('passes a router that names the origin, allows POST and both headers', () => {
    assert.deepEqual(judgePreflight(good(), ORIGIN), []);
  });
  it('passes a wildcard origin without credentials, and a wildcard header list', () => {
    assert.deepEqual(judgePreflight(good({ 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' }), ORIGIN), []);
  });
  it('negative: another origin, no origin, a failing status, no POST, a missing header', () => {
    assert.match(judgePreflight(good({ 'Access-Control-Allow-Origin': 'https://other.test' }), ORIGIN).join(), /another origin/);
    const none = good();
    none.headers.delete('Access-Control-Allow-Origin');
    assert.match(judgePreflight(none, ORIGIN).join(), /no allow-origin/);
    assert.match(judgePreflight({ ...good(), status: 403 }, ORIGIN).join(), /status 403/);
    assert.match(judgePreflight(good({ 'Access-Control-Allow-Methods': 'GET' }), ORIGIN).join(), /POST not allowed/);
    assert.match(judgePreflight(good({ 'Access-Control-Allow-Headers': 'Content-Type' }), ORIGIN).join(), /header authorization not allowed/);
  });
  it('negative: a wildcard origin with credentials is refused by browsers', () => {
    const h = good({ 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Credentials': 'true' });
    assert.match(judgePreflight(h, ORIGIN).join(), /wildcard origin with credentials/);
  });
});

describe('run', () => {
  const answer = (make) => async (url, init) => {
    answer.calls.push({ url, init });
    const r = make(url, init);
    return new Response(null, { status: r.status, headers: r.headers });
  };
  answer.calls = [];

  it('sends one key-less OPTIONS per router, path and origin, and reports ok', async () => {
    answer.calls = [];
    const lines = [];
    const bad = await run({ origins: [ORIGIN], routers: ROUTERS, fetchFn: answer(() => good()), log: (l) => lines.push(l) });
    assert.equal(bad, 0);
    assert.equal(answer.calls.length, ROUTERS.length * PATHS.length);
    for (const c of answer.calls) {
      assert.equal(c.init.method, 'OPTIONS');
      assert.equal(c.init.body, undefined); // no body
      assert.equal(Object.keys(c.init.headers).some((k) => k.toLowerCase() === 'authorization'), false); // no key, ever
      assert.equal(c.init.headers.Origin, ORIGIN);
    }
    assert.ok(lines.every((l) => l.startsWith('ok')));
  });

  it('negative: one router that blocks an origin makes the run fail, and a network error counts as a failure', async () => {
    const lines = [];
    const blocking = answer((url) => (url.includes('eu.') ? { status: 403, headers: new Headers() } : good()));
    assert.equal(await run({ origins: [ORIGIN], routers: ROUTERS, fetchFn: blocking, log: (l) => lines.push(l) }), PATHS.length);
    assert.ok(lines.some((l) => l.startsWith('FAIL') && l.includes('eu.api.otari.ai')));
    const down = async () => { throw new TypeError('fetch failed'); };
    assert.equal(await run({ origins: [ORIGIN], routers: [ROUTERS[0]], fetchFn: down, log: () => undefined }), PATHS.length);
  });
});

describe('productionOrigins', () => {
  it('reads every https origin the three Pages projects list', () => {
    const origins = productionOrigins(ROOT);
    for (const o of ['https://shapeshift-hotel.pages.dev', 'https://shapeshift-steward.pages.dev', 'https://shapeshift-taxi.pages.dev']) assert.ok(origins.includes(o), o);
    assert.ok(origins.every((o) => o.startsWith('https://')));
  });
});
