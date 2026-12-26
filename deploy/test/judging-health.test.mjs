// Tests deploy/judging-health.mjs against a stub fetch (no network). Run: node --test deploy/test/*.test.mjs
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { checkAll, checkOrigin } from '../judging-health.mjs';

const PAGE = '<html><title>Seabreeze Hotel</title></html>';
const page = (extra = {}, status = 200, body = PAGE) =>
  new Response(body, { status, headers: { 'Content-Type': 'text/html', 'Set-Cookie': 'ss_sid=abc; HttpOnly; Secure; SameSite=Strict', ...extra } });
const health = (status = 200, body = '{"ok":true}') => new Response(body, { status });
/** A fetch that answers by path: { '/llm/health': () => Response, '/': () => Response }. */
const stub = (routes) => async (url) => {
  const path = new URL(url).pathname;
  const answer = routes[path];
  if (!answer) throw Object.assign(new Error('no route'), { name: 'TypeError' });
  return answer();
};
const OK = { '/llm/health': () => health(), '/': () => page() };

describe('judging-health', () => {
  it('a healthy site has no problems', async () => {
    assert.deepEqual(await checkOrigin('hotel', 'https://h.example', stub(OK)), []);
  });
  it('names a spent cap, a wrong health body and a dead host', async () => {
    const spent = await checkOrigin('hotel', 'https://h.example', stub({ ...OK, '/llm/health': () => health(503, '{"ok":false}') }));
    assert.match(spent[0], /daily model cap is spent/);
    const odd = await checkOrigin('hotel', 'https://h.example', stub({ ...OK, '/llm/health': () => health(200, '{"ok":true,"env":"x"}') }));
    assert.match(odd[0], /not \{"ok":true\}/);
    const dead = await checkOrigin('hotel', 'https://h.example', stub({}));
    assert.equal(dead.length, 2);
  });
  it('flags a bot challenge, a missing session cookie and a non-HTML page', async () => {
    const challenge = await checkOrigin('taxi', 'https://t.example', stub({ ...OK, '/': () => page({ 'cf-mitigated': 'challenge' }, 403, '') }));
    assert.match(challenge.join(), /cf-mitigated/);
    const titled = await checkOrigin('taxi', 'https://t.example', stub({ ...OK, '/': () => page({}, 200, '<title>Just a moment...</title>') }));
    assert.match(titled.join(), /Just a moment/);
    const nocookie = await checkOrigin('taxi', 'https://t.example', stub({ ...OK, '/': () => new Response(PAGE, { headers: { 'Content-Type': 'text/html' } }) }));
    assert.match(nocookie.join(), /no ss_sid cookie/);
    const json = await checkOrigin('taxi', 'https://t.example', stub({ ...OK, '/': () => page({ 'Content-Type': 'application/json' }) }));
    assert.match(json.join(), /not an HTML page/);
  });
  it('asks for the home page like a browser: the session cookie exists only for Accept: text/html (live, 2026-12-26)', async () => {
    const middleware = async (url, init) => {
      if (new URL(url).pathname === '/llm/health') return health();
      return (init?.headers?.Accept ?? '').includes('text/html') ? page() : new Response(PAGE, { headers: { 'Content-Type': 'text/html' } });
    };
    assert.deepEqual(await checkOrigin('hotel', 'https://h.example', middleware), []);
  });
  it('retries a failing site once; a blip does not fail, a lasting fault does, and a healthy site is not asked twice', async () => {
    let calls = 0;
    const blip = async (url) => {
      const path = new URL(url).pathname;
      if (path === '/llm/health') {
        calls += 1;
        return calls === 1 ? health(502, 'bad gateway') : health();
      }
      return page();
    };
    const sleeps = [];
    const sleep = async (ms) => void sleeps.push(ms);
    assert.deepEqual(await checkAll({ hotel: 'https://h.example' }, { fetchFn: blip, retryMs: 7, sleep }), []);
    assert.deepEqual(sleeps, [7]);
    const down = await checkAll({ hotel: 'https://h.example', taxi: 'https://t.example' }, { fetchFn: stub({ ...OK, '/llm/health': () => health(500, 'x') }), retryMs: 0, sleep });
    assert.equal(down.length, 2);
    assert.deepEqual(sleeps, [7, 0]);
    assert.deepEqual(await checkAll({ hotel: 'https://h.example' }, { fetchFn: stub(OK), retryMs: 0, sleep }), []);
    assert.deepEqual(sleeps, [7, 0]);
  });
});
