// D-141: session bootstrap for a relay origin. On a Pages origin the middleware puts ss_sid on the first page response. A page
// served by someone else (the Next.js site on Vercel) never gets one, so the same cookie, from the same code, is also handed out
// by POST /llm/v1/session. It travels through the relay like any other /llm/v1 response, and the browser stores it for the page's host.
import { describe, expect, it } from 'vitest';
import { onRequestPost as bootstrap } from '../functions/llm/v1/session';
import { onRequestPost as chat } from '../functions/llm/v1/chat/completions';
import type { PagesContext } from '../src/cf-types';
import { COPY } from '../src/copy';
import type { Env } from '../src/env';
import { handleBootstrap } from '../src/bootstrap';
import { handleChat } from '../src/handler';
import { issueSession, readCookie, verifySession, withSession } from '../src/session';
import { IP, ORIGIN, SALT, SECRET, chatRequest, cookie, okProvider, rig, testConfig } from './helpers';

const URL_ = 'https://site.test/llm/v1/session';
const post = (o: { origin?: string | null; cookie?: string | null; url?: string } = {}) => {
  const h = new Headers({ 'CF-Connecting-IP': IP });
  if (o.origin !== null) h.set('Origin', o.origin ?? ORIGIN);
  if (o.cookie) h.set('Cookie', o.cookie);
  return new Request(o.url ?? URL_, { method: 'POST', headers: h });
};
const NOW = 1_800_000_000_000;
const cfg = testConfig();
const sidOf = (setCookie: string) => /ss_sid=([^;]+)/.exec(setCookie)?.[1] ?? '';

describe('POST /llm/v1/session', () => {
  it('a visitor with no cookie gets 204 and the same ss_sid cookie the middleware gives page responses', async () => {
    const res = await handleBootstrap(post(), cfg, NOW);
    expect(res.status).toBe(204);
    expect(await res.text()).toBe('');
    const set = res.headers.get('Set-Cookie') ?? '';
    expect(set).toMatch(/^ss_sid=[^;]+; HttpOnly; Secure; SameSite=Strict; Path=\/; Max-Age=86400$/);
    // Same minting code as the page path: compare against what withSession would add for the same request.
    const page = await withSession(new Request('https://site.test/', { headers: { Accept: 'text/html' } }), new Response('<html>', { headers: { 'Content-Type': 'text/html' } }), cfg, NOW);
    const shape = (s: string) => s.replace(/ss_sid=[^;]+/, 'ss_sid=X');
    expect(shape(set)).toBe(shape(page.headers.get('Set-Cookie') ?? ''));
  });

  it('the cookie is a valid session: verifySession accepts it, and the chat route accepts it', async () => {
    const set = (await handleBootstrap(post(), cfg, Date.now())).headers.get('Set-Cookie') ?? '';
    expect(await verifySession(sidOf(set), SECRET, Date.now(), cfg.sidTtlS)).not.toBeNull();
    const r = rig({ gemini: okProvider('hello').call });
    r.clock.t = Date.now();
    const res = await handleChat(await chatRequest(r.clock, undefined, { cookie: `ss_sid=${sidOf(set)}` }), r.deps);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('hello');
  });

  it('is private and never cached: no-store, varies on Cookie', async () => {
    const res = await handleBootstrap(post(), cfg, NOW);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(res.headers.get('Vary') ?? '').toContain('Cookie');
  });

  it('a visitor who already has a valid cookie keeps it: 204, no new Set-Cookie', async () => {
    const mine = await cookie(NOW);
    const res = await handleBootstrap(post({ cookie: mine }), cfg, NOW);
    expect(res.status).toBe(204);
    expect(res.headers.get('Set-Cookie')).toBeNull();
  });

  it('a forged, foreign-secret or expired cookie is replaced', async () => {
    const forged = `ss_sid=${(await issueSession('some-other-secret-0123456789-0123456789', NOW))}`;
    const expired = `ss_sid=${await issueSession(SECRET, NOW - (cfg.sidTtlS + 60) * 1000)}`;
    for (const c of [forged, expired, 'ss_sid=garbage', 'other=1']) {
      const res = await handleBootstrap(post({ cookie: c }), cfg, NOW);
      expect(res.headers.get('Set-Cookie') ?? '', c).toContain('ss_sid=');
      expect(readCookie(`ss_sid=${sidOf(res.headers.get('Set-Cookie') ?? '')}`)).not.toBeNull();
    }
  });

  it('each new visitor gets a different id', async () => {
    const a = sidOf((await handleBootstrap(post(), cfg, NOW)).headers.get('Set-Cookie') ?? '');
    const b = sidOf((await handleBootstrap(post(), cfg, NOW)).headers.get('Set-Cookie') ?? '');
    expect(a).not.toBe('');
    expect(a).not.toBe(b);
  });

  it('only an allowlisted Origin gets a cookie: a missing or foreign Origin is 403 with no Set-Cookie', async () => {
    for (const origin of [null, 'https://evil.test', 'null', ORIGIN + '.evil.test']) {
      const res = await handleBootstrap(post({ origin }), cfg, NOW);
      expect(res.status, String(origin)).toBe(403);
      expect(res.headers.get('Set-Cookie')).toBeNull();
      expect(await res.text()).toBe(COPY.origin);
    }
  });

  it('the relay origin is just another entry in SS_SITE_ORIGINS; the cookie has no Domain, so it binds to the host the browser used', async () => {
    const relay = 'https://listing.example';
    const c = testConfig({ SS_SITE_ORIGINS: `${ORIGIN},${relay}` });
    const res = await handleBootstrap(post({ origin: relay, url: 'https://listing.example/llm/v1/session' }), c, NOW);
    expect(res.status).toBe(204);
    expect(res.headers.get('Set-Cookie') ?? '').not.toMatch(/Domain=/i);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe(relay);
  });

  it('Secure is dropped only for local over plain http (the same rule as the page cookie)', async () => {
    const local = await handleBootstrap(post({ url: 'http://localhost:8881/llm/v1/session' }), testConfig({ SS_ENV: 'local' }), NOW);
    expect(local.headers.get('Set-Cookie') ?? '').not.toContain('Secure');
    const prod = await handleBootstrap(post({ url: 'http://x.test/llm/v1/session' }), testConfig({ SS_ENV: 'production', SS_SITE_ORIGINS: ORIGIN }), NOW);
    expect(prod.headers.get('Set-Cookie') ?? '').toContain('Secure');
  });

  it('relay headers play no part: no secret, no forwarded address, and nothing about them in the answer', async () => {
    const withRelay = testConfig({ SS_RELAY_SECRET: 'relay-secret-0123456789-0123456789-abcdef-RELAYMARK' });
    const req = post();
    req.headers.set('x-ss-relay-secret', 'relay-secret-0123456789-0123456789-abcdef-RELAYMARK');
    req.headers.set('x-ss-client-ip', '198.51.100.77');
    const res = await handleBootstrap(req, withRelay, NOW);
    expect(res.status).toBe(204);
    expect(JSON.stringify([...res.headers])).not.toMatch(/RELAYMARK|198\.51\.100\.77/);
  });
});

describe('the Pages Function around it', () => {
  const ctx = (request: Request, env: Env): PagesContext<Env> => ({ request, env, waitUntil: () => undefined, next: () => Promise.resolve(new Response('x')) });
  const ENV: Env = { SS_ENV: 'local', SS_MOCK_PROVIDER: 'true', SS_SID_SECRET: SECRET, SS_IP_SALT: SALT, SS_SITE_ORIGINS: ORIGIN };

  it('answers from env alone, and needs no Durable Object binding (a preview without LIMITER can still hand out cookies)', async () => {
    const preview: Env = { ...ENV, SS_ENV: 'preview', SS_MOCK_PROVIDER: '', SS_ALIAS_MAP: '{"ss-concierge":{"provider":"gemini","model":"m","max_tokens":600,"temperature":0.3}}', GEMINI_API_KEY: 'k-test-gemini' };
    const res = await bootstrap(ctx(post(), preview));
    expect(res.status).toBe(204);
    expect(res.headers.get('Set-Cookie')).toContain('ss_sid=');
    // the chat route in the same environment is the config failure, not a silent in-memory limiter
    expect((await chat(ctx(post({ url: 'https://site.test/llm/v1/chat/completions' }), preview))).status).toBe(503);
  });

  it('D-126: a broken config is the plain 503; variable names appear only in local, never values', async () => {
    const broken: Env = { ...ENV, SS_SID_SECRET: 'tooshort-secret-VALUE' };
    const dev = await bootstrap(ctx(post(), broken));
    expect(dev.status).toBe(503);
    expect(await dev.text()).toContain('SS_SID_SECRET');
    for (const SS_ENV of ['preview', 'production']) {
      const res = await bootstrap(ctx(post(), { ...broken, SS_ENV }));
      expect(res.status, SS_ENV).toBe(503);
      expect(await res.text(), SS_ENV).toBe(COPY.unavailable);
      expect(res.headers.get('Set-Cookie')).toBeNull();
    }
  });

  it('only POST is routed: the module exports no other method handler', async () => {
    const mod = await import('../functions/llm/v1/session');
    expect(Object.keys(mod).sort()).toEqual(['onRequestPost']);
  });
});
