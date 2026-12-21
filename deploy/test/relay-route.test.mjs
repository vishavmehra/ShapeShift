// Tests the listing relay (deploy/listing/app/api/llm/v1/[...path]/route.ts) with a stubbed fetch.
// Run: node --test deploy/test/*.test.mjs  (Node 22.18+ strips the TypeScript types by itself; no new dependency.)
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const file = join(here, '..', 'listing', 'app', 'api', 'llm', 'v1', '[...path]', 'route.ts');
const { POST } = await import(pathToFileURL(file).href);

const SECRET = 'relay-secret-for-tests-0123456789abcdef0123456789';
const realFetch = globalThis.fetch;
const saved = { ...process.env };
let calls;
let answer;

beforeEach(() => {
  calls = [];
  answer = () => new Response('data: hi\n\ndata: [DONE]\n\n', { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return answer();
  };
  process.env.SS_RELAY_SECRET = SECRET;
  process.env.SS_PROXY_ORIGIN = 'https://proxy.example/some/ignored/path';
  delete process.env.NODE_ENV;
});
afterEach(() => {
  globalThis.fetch = realFetch;
  for (const k of ['SS_RELAY_SECRET', 'SS_PROXY_ORIGIN', 'NODE_ENV']) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

const ctx = (...path) => ({ params: { path } });
const req = (headers = {}, body = '{"model":"ss-concierge"}') =>
  new Request('https://listing.example/api/llm/v1/chat/completions', { method: 'POST', headers, body });
const sent = () => Object.fromEntries(new Headers(calls[0].init.headers));

describe('routing', () => {
  it('forwards only the two proxy routes, to the fixed origin', async () => {
    assert.equal((await POST(req(), ctx('chat', 'completions'))).status, 200);
    assert.equal(calls[0].url, 'https://proxy.example/llm/v1/chat/completions');
    calls.length = 0;
    await POST(req(), ctx('session'));
    assert.equal(calls[0].url, 'https://proxy.example/llm/v1/session');
  });
  it('refuses any other path without calling the proxy', async () => {
    for (const path of [[], ['health'], ['chat'], ['chat', 'completions', 'x'], ['..', 'health'], ['session', '..']]) {
      assert.equal((await POST(req(), ctx(...path))).status, 404, path.join('/'));
    }
    assert.equal(calls.length, 0);
  });
  it('accepts params as a promise (Next 15)', async () => {
    const res = await POST(req(), { params: Promise.resolve({ path: ['session'] }) });
    assert.equal(res.status, 200);
  });
});

describe('request headers', () => {
  it('sets the secret and the client address, replacing anything the client sent', async () => {
    await POST(req({ 'x-ss-relay-secret': 'guess', 'x-ss-client-ip': '6.6.6.6', 'x-real-ip': '203.0.113.9' }), ctx('chat', 'completions'));
    assert.equal(sent()['x-ss-relay-secret'], SECRET);
    assert.equal(sent()['x-ss-client-ip'], '203.0.113.9');
  });
  it('never forwards a client-sent address when the platform reports none', async () => {
    await POST(req({ 'x-ss-client-ip': '6.6.6.6' }), ctx('chat', 'completions'));
    assert.equal(sent()['x-ss-relay-secret'], SECRET);
    assert.equal('x-ss-client-ip' in sent(), false);
  });
  it('reads the address from x-real-ip, then x-vercel-forwarded-for, then the first x-forwarded-for entry', async () => {
    await POST(req({ 'x-forwarded-for': '198.51.100.7, 10.0.0.1' }), ctx('session'));
    assert.equal(sent()['x-ss-client-ip'], '198.51.100.7');
    calls.length = 0;
    await POST(req({ 'x-vercel-forwarded-for': '2001:db8::1', 'x-forwarded-for': '198.51.100.7' }), ctx('session'));
    assert.equal(sent()['x-ss-client-ip'], '2001:db8::1');
    calls.length = 0;
    await POST(req({ 'x-real-ip': '192.0.2.1', 'x-vercel-forwarded-for': '2001:db8::1' }), ctx('session'));
    assert.equal(sent()['x-ss-client-ip'], '192.0.2.1');
  });
  it('drops a value that is not one address', async () => {
    await POST(req({ 'x-real-ip': '1.2.3.4, 5.6.7.8' }), ctx('session'));
    assert.equal('x-ss-client-ip' in sent(), false);
    calls.length = 0;
    await POST(req({ 'x-real-ip': 'unknown; x-ss: 1' }), ctx('session')); // a CRLF cannot even be built into a Headers value
    assert.equal('x-ss-client-ip' in sent(), false);
  });
  it('forwards Origin, Content-Type, Accept and only the ss_sid cookie', async () => {
    await POST(
      req({
        Origin: 'https://listing.example', 'Content-Type': 'application/json', Accept: 'text/event-stream',
        Cookie: 'next-auth.session-token=LISTING-LOGIN; ss_sid=abc.def; other=1', Authorization: 'Bearer user-key',
        'x-api-key': 'k', 'x-goog-api-key': 'g',
      }),
      ctx('chat', 'completions'),
    );
    const h = sent();
    assert.equal(h.origin, 'https://listing.example');
    assert.equal(h['content-type'], 'application/json');
    assert.equal(h.accept, 'text/event-stream');
    assert.equal(h.cookie, 'ss_sid=abc.def');
    for (const name of ['authorization', 'x-api-key', 'x-goog-api-key']) assert.equal(name in h, false, name);
  });
  it('sends no cookie when the visitor has no ss_sid', async () => {
    await POST(req({ Cookie: 'next-auth.session-token=LISTING-LOGIN' }), ctx('session'));
    assert.equal('cookie' in sent(), false);
  });
  it('forwards the body bytes unchanged, POST, no redirects followed', async () => {
    await POST(req({}, '{"a":"b"}'), ctx('chat', 'completions'));
    assert.equal(calls[0].init.method, 'POST');
    assert.equal(calls[0].init.redirect, 'manual');
    assert.equal(new TextDecoder().decode(calls[0].init.body), '{"a":"b"}');
  });
});

describe('response', () => {
  it('streams the body through and keeps the status and Content-Type', async () => {
    const enc = new TextEncoder();
    let release;
    const gate = new Promise((r) => (release = r));
    answer = () =>
      new Response(
        new ReadableStream({
          async start(c) {
            c.enqueue(enc.encode('data: one\n\n'));
            await gate;
            c.enqueue(enc.encode('data: [DONE]\n\n'));
            c.close();
          },
        }),
        { status: 200, headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store' } },
      );
    const res = await POST(req(), ctx('chat', 'completions'));
    assert.equal(res.headers.get('content-type'), 'text/event-stream; charset=utf-8');
    const reader = res.body.getReader();
    assert.equal(new TextDecoder().decode((await reader.read()).value), 'data: one\n\n'); // arrives before the stream ends
    release();
    assert.equal(new TextDecoder().decode((await reader.read()).value), 'data: [DONE]\n\n');
  });
  it('passes every Set-Cookie back unchanged and a 204 stays empty', async () => {
    const a = 'ss_sid=tok; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=86400';
    const b = 'other=1; Path=/';
    answer = () => {
      const h = new Headers();
      h.append('Set-Cookie', a);
      h.append('Set-Cookie', b);
      return new Response(null, { status: 204, headers: h });
    };
    const res = await POST(req(), ctx('session'));
    assert.equal(res.status, 204);
    assert.deepEqual(res.headers.getSetCookie(), [a, b]);
  });
  it('relays 429 and its text as they are', async () => {
    answer = () => new Response('Questions are busy', { status: 429, headers: { 'Content-Type': 'text/plain' } });
    const res = await POST(req(), ctx('chat', 'completions'));
    assert.equal(res.status, 429);
    assert.equal(await res.text(), 'Questions are busy');
  });
  it('drops length, encoding and any x-ss-* header; the secret is in no header and no body', async () => {
    answer = () =>
      new Response('ok', {
        status: 200,
        headers: { 'Content-Type': 'text/plain', 'x-ss-relay-secret': SECRET, 'x-ss-client-ip': '1.1.1.1', 'Content-Encoding': 'gzip', 'Content-Length': '999' },
      });
    const res = await POST(req(), ctx('chat', 'completions'));
    for (const name of ['x-ss-relay-secret', 'x-ss-client-ip', 'content-encoding', 'content-length']) assert.equal(res.headers.has(name), false, name);
    const all = [...res.headers].map(([k, v]) => `${k}: ${v}`).join('\n') + (await res.text());
    assert.equal(all.includes(SECRET), false);
  });
});

describe('failures', () => {
  it('does not follow or pass on a redirect', async () => {
    answer = () => new Response(null, { status: 302, headers: { Location: 'https://evil.example/' } });
    const res = await POST(req(), ctx('chat', 'completions'));
    assert.equal(res.status, 502);
    assert.equal(res.headers.has('location'), false);
  });
  it('answers 502 when the proxy is unreachable, without naming anything', async () => {
    globalThis.fetch = async () => {
      throw new Error(`connect failed with ${SECRET}`);
    };
    const res = await POST(req(), ctx('chat', 'completions'));
    assert.equal(res.status, 502);
    assert.equal((await res.text()).includes(SECRET), false);
  });
  it('fails closed (503) when the secret or the proxy origin is not set', async () => {
    delete process.env.SS_RELAY_SECRET;
    assert.equal((await POST(req(), ctx('session'))).status, 503);
    process.env.SS_RELAY_SECRET = SECRET;
    delete process.env.SS_PROXY_ORIGIN;
    assert.equal((await POST(req(), ctx('session'))).status, 503);
    process.env.SS_PROXY_ORIGIN = 'not a url';
    assert.equal((await POST(req(), ctx('session'))).status, 503);
    assert.equal(calls.length, 0);
  });
  it('refuses a plain-http proxy origin in production', async () => {
    process.env.NODE_ENV = 'production';
    process.env.SS_PROXY_ORIGIN = 'http://proxy.example';
    assert.equal((await POST(req(), ctx('session'))).status, 503);
    assert.equal(calls.length, 0);
  });
  it('refuses a body over the cap before calling the proxy', async () => {
    const res = await POST(req({}, 'x'.repeat(128 * 1024 + 1)), ctx('chat', 'completions'));
    assert.equal(res.status, 413);
    assert.equal(calls.length, 0);
  });
});
