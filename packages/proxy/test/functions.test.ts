// The Pages Function files, end to end with env alone (SS_ENV=local + mock provider).
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PagesContext } from '../src/cf-types';
import type { Env } from '../src/env';
import { COPY } from '../src/copy';
import { onRequest } from '../functions/_middleware';
import { onRequestPost, onRequestOptions } from '../functions/llm/v1/chat/completions';
import { onRequestGet } from '../functions/llm/health';
import { issueSession } from '../src/session';
import { IP, MARKER, ORIGIN, SALT, SECRET, envWithout, runtimeRead } from './helpers';

const MOCK_ENV: Env = {
  SS_ENV: 'local', SS_MOCK_PROVIDER: 'true', SS_SID_SECRET: SECRET, SS_IP_SALT: SALT, SS_SITE_ORIGINS: ORIGIN,
};

const ctx = (request: Request, env: Env, next: () => Promise<Response> = () => Promise.resolve(new Response('x'))): PagesContext<Env> =>
  ({ request, env, waitUntil: () => undefined, next });

const post = async (env: Env, body: unknown = { model: 'ss-concierge', stream: true, messages: [{ role: 'user', content: MARKER }] }) =>
  new Request('https://site.test/llm/v1/chat/completions', {
    method: 'POST',
    headers: { Origin: ORIGIN, 'Content-Type': 'application/json', 'CF-Connecting-IP': IP, Cookie: `ss_sid=${await issueSession(env.SS_SID_SECRET ?? SECRET, Date.now())}` },
    body: JSON.stringify(body),
  });

afterEach(() => vi.restoreAllMocks());

describe('POST /llm/v1/chat/completions (Pages Function)', () => {
  it('serves the mock stream from env alone, with the in-memory limiter', async () => {
    const lines: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...a: unknown[]) => void lines.push(a.join(' ')));
    const res = await onRequestPost(ctx(await post(MOCK_ENV), MOCK_ENV));
    expect(res.status).toBe(200);
    expect(res.headers.get('X-Nsdeploy-LLM-Route')).toBe('mock');
    const v = runtimeRead(await res.text());
    expect(v.done && v.finishReason === 'stop').toBe(true);
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] ?? '')).toMatchObject({ event: 'chat', status: 200, provider: 'mock', alias: 'ss-concierge' });
    expect(lines.join('')).not.toContain(MARKER);
  });

  it('OPTIONS preflight for the allowed origin', async () => {
    const req = new Request('https://site.test/llm/v1/chat/completions', { method: 'OPTIONS', headers: { Origin: ORIGIN } });
    expect((await onRequestOptions(ctx(req, MOCK_ENV))).status).toBe(204);
  });

  it('D-126: bad config is a generic 503; variable NAMES appear only in local, never values', async () => {
    const broken: Env = { ...MOCK_ENV, SS_SID_SECRET: 'tooshort-secret-VALUE' };
    const dev = await onRequestPost(ctx(await post(MOCK_ENV), broken));
    expect(dev.status).toBe(503);
    const devText = await dev.text();
    expect(devText).toContain('SS_SID_SECRET');
    expect(devText).not.toContain('tooshort-secret-VALUE');

    // A preview URL is as public as production: no variable names there either.
    for (const SS_ENV of ['preview', 'production']) {
      const res = await onRequestPost(ctx(await post(MOCK_ENV), { ...broken, SS_ENV }));
      expect(res.status, SS_ENV).toBe(503);
      expect(await res.text(), SS_ENV).toBe(COPY.unavailable);
    }
    const unknownEnv = await onRequestPost(ctx(await post(MOCK_ENV), { ...broken, SS_ENV: 'wat' }));
    expect(await unknownEnv.text()).toBe(COPY.unavailable);
  });

  it('D-141 + D-126: a bad SS_RELAY_SECRET is named in local only; preview and production give the plain 503, never the value', async () => {
    const broken: Env = { ...MOCK_ENV, SS_RELAY_SECRET: 'short-relay-secret-VALUE' };
    const dev = await onRequestPost(ctx(await post(MOCK_ENV), broken));
    expect(dev.status).toBe(503);
    const devText = await dev.text();
    expect(devText).toContain('SS_RELAY_SECRET');
    expect(devText).not.toContain('short-relay-secret-VALUE');
    for (const SS_ENV of ['preview', 'production']) {
      const res = await onRequestPost(ctx(await post(MOCK_ENV), { ...broken, SS_ENV }));
      expect(res.status, SS_ENV).toBe(503);
      const text = await res.text();
      expect(text, SS_ENV).toBe(COPY.unavailable);
      expect(text).not.toMatch(/RELAY|short-relay/);
    }
  });

  it('outside local, a missing Durable Object binding is a config failure, not a silent in-memory limiter, and says nothing about why', async () => {
    const env = envWithout({ SS_ENV: 'preview', SS_SID_SECRET: SECRET }, 'SS_MOCK_PROVIDER'); // real keys, no LIMITER binding
    const res = await onRequestPost(ctx(await post(env), env));
    expect(res.status).toBe(503);
    expect(await res.text()).toBe(COPY.unavailable); // D-126: not even the word LIMITER
  });

  it('mock mode is refused outside local', async () => {
    const res = await onRequestPost(ctx(await post(MOCK_ENV), { ...MOCK_ENV, SS_ENV: 'preview' }));
    expect(res.status).toBe(503);
  });
});

describe('GET /llm/health (Pages Function)', () => {
  it('D-126: broken config in preview or production is the plain 503, in local it names the variables', async () => {
    const broken: Env = { ...MOCK_ENV, SS_SID_SECRET: 'tooshort-secret-VALUE' };
    const get = (SS_ENV: string) => onRequestGet(ctx(new Request('https://site.test/llm/health'), { ...broken, SS_ENV }));
    expect(await (await get('local')).text()).toContain('SS_SID_SECRET');
    for (const env of ['preview', 'production']) expect(await (await get(env)).text(), env).toBe(COPY.unavailable);
  });

  it('answers from env alone', async () => {
    const res = await onRequestGet(ctx(new Request('https://site.test/llm/health'), MOCK_ENV));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, env: 'local', providers: { mock: 'ok' } });
  });
});

describe('Pages middleware', () => {
  const page = new Request('https://site.test/', { headers: { Accept: 'text/html' } });

  it('adds the cookie to a page response, and the cookie works on the chat route', async () => {
    const res = await onRequest(ctx(page, MOCK_ENV, () => Promise.resolve(new Response('<html>', { headers: { 'Content-Type': 'text/html' } }))));
    const set = res.headers.get('Set-Cookie') ?? '';
    expect(set).toContain('HttpOnly');
    const chat = new Request('https://site.test/llm/v1/chat/completions', {
      method: 'POST',
      headers: { Origin: ORIGIN, Cookie: set.split(';')[0] ?? '' },
      body: JSON.stringify({ model: 'ss-concierge', stream: true, messages: [{ role: 'user', content: 'hi' }] }),
    });
    const out = await onRequestPost(ctx(chat, MOCK_ENV));
    expect(out.status).toBe(200);
    await out.text();
  });

  it('never breaks a page: error responses and broken config pass through unchanged', async () => {
    const notFound = await onRequest(ctx(page, MOCK_ENV, () => Promise.resolve(new Response('no', { status: 404 }))));
    expect(notFound.status).toBe(404);
    expect(notFound.headers.get('Set-Cookie')).toBeNull();
    const broken = await onRequest(ctx(page, {}, () => Promise.resolve(new Response('ok'))));
    expect(broken.status).toBe(200);
    expect(broken.headers.get('Set-Cookie')).toBeNull();
  });
});
