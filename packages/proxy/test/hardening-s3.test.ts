// Security review 13, findings 7-15 (scratchpad/reports/13-a937bc8a799158335.txt).
import { afterEach, describe, expect, it, vi } from 'vitest';
import example from '../.dev.vars.example?raw';
import routesRaw from '../_routes.json?raw';
import type { PagesContext } from '../src/cf-types';
import { parseConfig } from '../src/config-parse';
import type { Env } from '../src/env';
import { handleChat } from '../src/handler';
import { Limiter, doLimiter } from '../src/limiter-do';
import { UsageTap } from '../src/stream';
import { onRequestGet } from '../functions/llm/health';
import {
  FakeClock, ORIGIN, SALT, SECRET, chatRequest, cookie, envWithout, fake, hangingProvider, okProvider, rig, statusProvider, testEnv, textFrame,
} from './helpers';

const encode = (s: string) => new TextEncoder().encode(s);

describe('#7 config refuses what a deployment must never run with', () => {
  // The values a user gets by copying .dev.vars.example verbatim.
  const copied: Env = Object.fromEntries(
    example.split('\n').filter((l) => l.includes('=') && !l.startsWith('#')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
  );
  const deploy = (env: 'preview' | 'production') => parseConfig({ ...copied, SS_ENV: env, SS_MOCK_PROVIDER: '' });
  const names = (r: ReturnType<typeof parseConfig>) => (r.ok ? [] : r.missing);

  it('the copied example file is refused outside local: placeholder secrets, keys, account id, http origins', () => {
    for (const env of ['preview', 'production'] as const) {
      expect(names(deploy(env)), env).toEqual(expect.arrayContaining(['SS_SID_SECRET', 'SS_IP_SALT', 'NEBIUS_API_KEY', 'CF_AI_TOKEN', 'CF_ACCOUNT_ID', 'SS_SITE_ORIGINS']));
    }
  });

  it('...but the same file works on a laptop (local, mock)', () => {
    expect(parseConfig({ ...copied }).ok).toBe(true);
  });

  it('refuses an identical secret and salt, in any environment', () => {
    const same = SECRET; // 38 chars, passes both length checks
    expect(names(parseConfig(testEnv({ SS_IP_SALT: same })))).toEqual(expect.arrayContaining(['SS_SID_SECRET', 'SS_IP_SALT']));
    expect(names(parseConfig(testEnv({ SS_ENV: 'production', SS_IP_SALT: same, SS_SITE_ORIGINS: 'https://a.test' })))).toContain('SS_IP_SALT');
  });

  it('http origins: refused in preview and production, allowed in local; https always fine', () => {
    for (const env of ['preview', 'production'] as const) {
      expect(names(parseConfig(testEnv({ SS_ENV: env, SS_SITE_ORIGINS: 'https://a.test,http://localhost:8781' }))), env).toContain('SS_SITE_ORIGINS');
      expect(parseConfig(testEnv({ SS_ENV: env, SS_SITE_ORIGINS: 'https://a.test' })).ok, env).toBe(true);
    }
    expect(parseConfig(testEnv({ SS_ENV: 'local', SS_SITE_ORIGINS: 'http://localhost:8781' })).ok).toBe(true);
  });

  it('real-looking values pass outside local', () => {
    const real = testEnv({ SS_ENV: 'production', SS_SITE_ORIGINS: 'https://a.test', SS_IP_SALT: `${SALT}-different` });
    expect(parseConfig(real).ok).toBe(true);
  });
});

describe('#9 message roles must be strings', () => {
  it('role as an array, object or number is a 400 and costs no provider start', async () => {
    const p = okProvider();
    const r = rig({ nebius: p.call });
    for (const role of [['user'], { a: 1 }, 7, null, true]) {
      const res = await handleChat(await chatRequest(r.clock, { model: 'ss-concierge', stream: true, messages: [{ role, content: 'x' }] }), r.deps);
      expect(res.status, JSON.stringify(role)).toBe(400);
    }
    expect(p.seen).toHaveLength(0);
    expect(r.core.snapshot().starts['nebius'] ?? []).toHaveLength(0);
  });
});

describe('#10 a client that leaves before the first byte hands back the half-open probe', () => {
  const openBreaker = async (r: ReturnType<typeof rig>) => {
    for (let i = 0; i < 3; i++) await r.core.report({ provider: 'nebius', ok: false, limits: r.deps.cfg.limits });
    r.clock.t += 60_000; // half-open
  };

  it('abort while waiting for the first byte releases the probe and counts nothing against the provider', async () => {
    const hang = hangingProvider();
    const r = rig({ nebius: hang.call }, { SS_FIRST_BYTE_MS: '30000' });
    await openBreaker(r);
    const failsBefore = r.core.snapshot().breakers['nebius']?.fails;
    const ac = new AbortController();
    const pending = handleChat(await chatRequest(r.clock, undefined, { signal: ac.signal }), r.deps);
    while (hang.seen.length === 0) await new Promise((res) => setTimeout(res, 2));
    expect(r.core.snapshot().breakers['nebius']?.probeAt).not.toBeNull(); // this request holds the probe
    ac.abort();
    await pending;
    expect(r.core.snapshot().breakers['nebius']?.probeAt).toBeNull(); // handed back
    expect(r.core.snapshot().breakers['nebius']?.fails).toBe(failsBefore); // not a provider failure
    expect(await r.core.slot({ provider: 'nebius', queueMs: 8000, limits: r.deps.cfg.limits })).toBe('ok'); // next request can probe
  });

  it('a genuine provider failure still re-opens the breaker (the probe is spent, not released)', async () => {
    const r = rig({ nebius: statusProvider(500).call });
    await openBreaker(r);
    await handleChat(await chatRequest(r.clock), r.deps);
    expect(r.core.snapshot().breakers['nebius']?.openedAt).toBe(r.clock.t);
    expect(await r.core.slot({ provider: 'nebius', queueMs: 8000, limits: r.deps.cfg.limits })).toBe('open');
  });
});

// (Leading or trailing spaces cannot be tested: the Fetch Headers API strips them before the proxy sees the value.)
describe('#12 Origin must match exactly', () => {
  it.each([
    ['HTTPS://SITE.TEST'], ['https://site.test:443'], ['https://site.test.'], ['https://site.test/'],
    ['https://site.test.evil.test'], ['https://evil.test/https://site.test'], ['null'], [''],
    ['https://sub.site.test'], ['http://site.test'], ['https://site.test:8443'],
  ])('refuses Origin %j', async (origin) => {
    const p = okProvider();
    const r = rig({ nebius: p.call });
    const res = await handleChat(await chatRequest(r.clock, undefined, { origin }), r.deps);
    expect(res.status).toBe(403);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull();
    expect(p.seen).toHaveLength(0);
  });

  it('control: the exact origin is accepted', async () => {
    const r = rig({ nebius: okProvider().call });
    const res = await handleChat(await chatRequest(r.clock, undefined, { origin: ORIGIN }), r.deps);
    expect(res.status).toBe(200);
    await res.text();
  });
});

describe('#14 a provider that stalls or sends junk after the first byte', () => {
  it('silence longer than SS_FIRST_BYTE_MS ends the stream with the error frame, frees upstream, counts as a failure', async () => {
    let upstreamCancelled = false;
    const stall = fake(() => new Response(new ReadableStream<Uint8Array>({
      start(c) { c.enqueue(encode(textFrame('first'))); }, // then nothing, ever
      cancel() { upstreamCancelled = true; },
    })));
    const r = rig({ nebius: stall.call }, { SS_FIRST_BYTE_MS: '40' });
    const res = await handleChat(await chatRequest(r.clock), r.deps);
    const reader = res.body?.getReader();
    const dec = new TextDecoder();
    expect(dec.decode((await reader?.read())?.value)).toContain('first');
    const t = Date.now();
    expect(dec.decode((await reader?.read())?.value)).toContain('"type":"stream_error"');
    expect(Date.now() - t).toBeLessThan(2000);
    await expect(reader?.read()).rejects.toThrow();
    expect(upstreamCancelled).toBe(true);
    expect(r.logs.at(-1)).toMatchObject({ status: 200, outcome: 'stream_error' });
    expect(r.core.snapshot().breakers['nebius']?.fails).toBe(1);
  });

  it('a provider that keeps talking within the limit is not cut off', async () => {
    const chatty = fake(() => new Response(new ReadableStream<Uint8Array>({
      async start(c) {
        for (let i = 0; i < 4; i++) {
          c.enqueue(encode(textFrame(`p${i} `)));
          await new Promise((res) => setTimeout(res, 20));
        }
        c.close();
      },
    })));
    const r = rig({ nebius: chatty.call }, { SS_FIRST_BYTE_MS: '200' });
    const res = await handleChat(await chatRequest(r.clock), r.deps);
    expect(await res.text()).toContain('p3');
    expect(r.logs.at(-1)?.outcome).toBe('ok');
  });

  it('the usage tap never buffers more than its line cap, and recovers at the next line', () => {
    const tap = new UsageTap(1000);
    for (let i = 0; i < 64; i++) {
      tap.push(encode('x'.repeat(16 * 1024))); // 1 MiB with no newline
      expect(tap.pending).toBeLessThanOrEqual(1000);
    }
    tap.push(encode('\n'));
    tap.push(encode(`data: ${JSON.stringify({ usage: { prompt_tokens: 7, completion_tokens: 3 } })}\n`));
    expect([tap.tokensIn, tap.tokensOut]).toEqual([7, 3]);
  });

  it('an over-long line is skipped whole, even one that contains usage; a line at the cap is read', () => {
    const usage = (n: number) => `data: ${JSON.stringify({ usage: { prompt_tokens: n, completion_tokens: 1 }, pad: '' })}`;
    const tap = new UsageTap(120);
    const fat = usage(99).replace('"pad":""', `"pad":"${'p'.repeat(500)}"`);
    tap.push(encode(`${fat}\n`));
    expect(tap.tokensIn).toBeNull();
    const exact = usage(5);
    expect(exact.length).toBeLessThanOrEqual(120);
    tap.push(encode(`${exact}\n`));
    expect(tap.tokensIn).toBe(5);
  });
});

describe('#13 provider fetch never follows redirects', () => {
  // workerd throws "Invalid redirect value" for redirect: 'error' unless the fetch_redirect_error compat flag is
  // on (proven with a probe on wrangler 4.176.0, compatibility_date 2026-12-01): every provider call would fail.
  // So the proxy uses 'manual', which needs no flag, and a 3xx answer is a failed provider response.
  it('redirect: "manual" is set (never "follow", never the flag-gated "error")', async () => {
    const { buildProviders } = await import('../src/providers');
    const { testConfig } = await import('./helpers');
    const seen: RequestInit[] = [];
    const table = buildProviders(testConfig(), (_u, init) => (seen.push(init), Promise.resolve(new Response(null))));
    await table.nebius?.({ model: 'm', maxTokens: 64, temperature: 0, messages: [] }, new AbortController().signal);
    expect(seen[0]?.redirect).toBe('manual');
  });

  it('a 3xx provider answer is a fault with no body used and no second request', async () => {
    const { openFirstByte } = await import('../src/stream');
    let calls = 0;
    const redirecting = () => (calls++, Promise.resolve(new Response(null, { status: 302, headers: { Location: 'https://evil.test/steal' } })));
    const r = await openFirstByte(redirecting, { model: 'm', maxTokens: 64, temperature: 0, messages: [] }, new AbortController().signal, 1000);
    expect(r).toEqual({ ok: false, status: 302, fault: true });
    expect(calls).toBe(1);
  });
});

describe('#15 Set-Cookie responses are private; static assets skip the middleware', () => {
  it('a response that gains ss_sid is private, revalidated and varies on Cookie', async () => {
    const { withSession } = await import('../src/session');
    const { testConfig } = await import('./helpers');
    const page = new Response('<html>', { headers: { 'Content-Type': 'text/html', 'Cache-Control': 'public, max-age=3600' } });
    const out = await withSession(new Request('https://site.test/', { headers: { Accept: 'text/html' } }), page, testConfig(), 1_800_000_000_000);
    expect(out.headers.get('Set-Cookie')).toContain('ss_sid=');
    expect(out.headers.get('Cache-Control')).toBe('private, no-cache');
    expect(out.headers.get('Vary')).toContain('Cookie');
  });

  it('a response that keeps its existing cookie is left untouched', async () => {
    const { issueSession, withSession } = await import('../src/session');
    const { testConfig } = await import('./helpers');
    const t = 1_800_000_000_000;
    const page = new Response('<html>', { headers: { 'Cache-Control': 'public, max-age=3600' } });
    const req = new Request('https://site.test/', { headers: { Accept: 'text/html', Cookie: `ss_sid=${await issueSession(SECRET, t)}` } });
    const out = await withSession(req, page, testConfig(), t);
    expect(out.headers.get('Cache-Control')).toBe('public, max-age=3600');
    expect(out.headers.get('Set-Cookie')).toBeNull();
  });

  it('a 304 revalidation can refresh an expired cookie', async () => {
    const { sessionEntry } = await import('../src/entry');
    const req = new Request('https://site.test/', { headers: { Accept: 'text/html' } });
    const ctx = { request: req, env: testEnv(), waitUntil: () => undefined, next: () => Promise.resolve(new Response(null, { status: 304 })) };
    const res = await sessionEntry(ctx as PagesContext<Env>);
    expect(res.status).toBe(304);
    expect(res.headers.get('Set-Cookie')).toContain('ss_sid=');
  });

  describe('_routes.json', () => {
    const routes = JSON.parse(routesRaw) as { version: number; include: string[]; exclude: string[] };
    const matches = (rule: string, path: string) => new RegExp(`^${rule.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`).test(path);
    const runsFunction = (path: string) => routes.include.some((r) => matches(r, path)) && !routes.exclude.some((r) => matches(r, path));

    it('is a valid Pages routing file within the documented limits', () => {
      // Proven locally with `wrangler pages dev` (workerd): the file is honoured, and without it assets reach the middleware.
      // VERIFY IN CLOUDFLARE: version 1, at most 100 rules in total, each at most 100 characters, `*` wildcard only,
      // and the deployed edge matches these patterns the same way.
      expect(routes.version).toBe(1);
      expect(routes.include.length + routes.exclude.length).toBeLessThanOrEqual(100);
      for (const r of [...routes.include, ...routes.exclude]) {
        expect(r.length).toBeLessThanOrEqual(100);
        expect(r.startsWith('/')).toBe(true);
      }
    });

    it('runs the Functions for the proxy routes and for pages', () => {
      for (const p of ['/llm/health', '/llm/v1/chat/completions', '/', '/index.html', '/rooms.html', '/rooms', '/book']) {
        expect(runsFunction(p), p).toBe(true);
      }
    });

    it('skips static assets', () => {
      for (const p of ['/css/site.css', '/js/app.js', '/runtime/engine.js', '/runtime/sandbox-worker.js', '/favicon.svg', '/agent-manifest.json',
        '/models/face.task', '/copy/en.json', '/data/rooms.json', '/img/a.webp', '/fonts/x.woff2', '/.well-known/agent.json']) {
        expect(runsFunction(p), p).toBe(false);
      }
    });
  });
});

describe('#8 /llm/health cannot be used to burn Durable Object quota', () => {
  afterEach(() => vi.useRealTimers());

  // A real Limiter behind a namespace that counts the calls it receives and the storage writes it makes.
  function counted() {
    const clock = new FakeClock();
    const store = new Map<string, unknown>();
    const puts = { n: 0 };
    const limiter = new Limiter({
      storage: {
        get: <T,>(k: string) => Promise.resolve(store.get(k) as T | undefined),
        put: (k: string, v: unknown) => { puts.n++; store.set(k, JSON.parse(JSON.stringify(v))); return Promise.resolve(); },
      },
      blockConcurrencyWhile: (fn) => fn(),
    }, clock);
    const calls = { n: 0 };
    const ns = { idFromName: (n: string) => n, get: () => ({ fetch: (u: string, i?: RequestInit) => (calls.n++, limiter.fetch(new Request(u, i))) }) };
    return { ns, puts, calls, clock };
  }
  const LIMITS = { perMin: 6, perDay: 60, ipMult: 3, cap: 800, rpm: 10, breakerMs: 60_000, breakerFails: 3 };
  const hex = (c: string) => c.repeat(16);

  it('the Durable Object writes storage only when state changed', async () => {
    const { ns, puts, clock } = counted();
    const port = doLimiter(ns, { ...LIMITS, perMin: 1 });
    await port.health();
    expect(puts.n).toBe(0); // a read
    expect((await port.begin({ visitor: hex('a'), ip: hex('b') })).ok).toBe(true);
    expect(puts.n).toBe(1);
    expect((await port.begin({ visitor: hex('a'), ip: hex('b') })).ok).toBe(false); // refused
    await port.health();
    await port.report('nebius', true); // success on a healthy breaker: nothing to record
    await port.release('nebius'); // no probe held
    expect(puts.n).toBe(1);
    await port.report('nebius', false);
    expect(puts.n).toBe(2);
    clock.t += 1;
  });

  it('refuses unknown provider names so per-provider state stays bounded', async () => {
    const { ns } = counted();
    const port = doLimiter(ns, LIMITS);
    // @ts-expect-error: deliberately outside ProviderId
    await expect(port.slot('bogus', 8000)).rejects.toThrow();
    // @ts-expect-error: deliberately outside ProviderId
    await expect(port.report('__proto__', false)).rejects.toThrow();
    // @ts-expect-error: deliberately outside ProviderId
    await expect(port.release('bogus')).rejects.toThrow();
  });

  it('many health calls share one Durable Object read per TTL, concurrent ones included', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(1_800_000_000_000);
    const { ns, puts, calls } = counted();
    const env: Env = { ...envWithout({}), LIMITER: ns };
    const ctx = (): PagesContext<Env> => ({ request: new Request('https://site.test/llm/health'), env, waitUntil: () => undefined, next: () => Promise.resolve(new Response()) });

    const burst = await Promise.all(Array.from({ length: 25 }, () => onRequestGet(ctx())));
    expect(burst.every((r) => r.status === 200)).toBe(true);
    for (let i = 0; i < 25; i++) await onRequestGet(ctx());
    expect(calls.n).toBe(1);
    expect(puts.n).toBe(0);

    vi.setSystemTime(1_800_000_000_000 + 10_000);
    await onRequestGet(ctx());
    expect(calls.n).toBe(2);
  });

  it('a Durable Object outage on health is also remembered for the TTL (no retry storm)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(1_800_000_000_000);
    const calls = { n: 0 };
    const ns = { idFromName: (n: string) => n, get: () => ({ fetch: () => (calls.n++, Promise.reject(new Error('do down'))) }) };
    const env: Env = { ...testEnv(), LIMITER: ns };
    const get = () => onRequestGet({ request: new Request('https://site.test/llm/health'), env, waitUntil: () => undefined, next: () => Promise.resolve(new Response()) });
    for (let i = 0; i < 10; i++) expect((await get()).status).toBe(503);
    expect(calls.n).toBe(1);
  });
});

// keep the unused-import linter honest about helpers used only in some blocks
void cookie;
