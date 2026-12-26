// Admission: Origin, cookie, body, alias, limits, queue (docs/flow.md §2.4, testing.md §13B).
import { describe, expect, it } from 'vitest';
import { COPY } from '../src/copy';
import { handleChat, handlePreflight } from '../src/handler';
import { ORIGIN, SECRET, chatRequest, cookie, okProvider, rig, statusProvider } from './helpers';

const DAY = 86_400_000;
type Chat = Parameters<typeof chatRequest>;
interface Out { status: number; headers: Headers; text: string }

// Sends one request and reads the whole body, so a stream finishes and its log line is written.
async function send(r: ReturnType<typeof rig>, body?: Chat[1], opts?: Chat[2]): Promise<Out> {
  const res = await handleChat(await chatRequest(r.clock, body, opts), r.deps);
  return { status: res.status, headers: res.headers, text: await res.text() };
}

describe('Origin allowlist (403)', () => {
  it('rejects an unlisted Origin and a missing Origin; never calls a provider; no CORS echo', async () => {
    const p = okProvider();
    const r = rig({ nebius: p.call });
    for (const origin of ['https://evil.test', 'http://site.test', null]) {
      const out = await send(r, undefined, { origin });
      expect(out.status).toBe(403);
      expect(out.headers.get('Content-Type')).toMatch(/^text\/plain/);
      expect(out.headers.get('Access-Control-Allow-Origin')).toBeNull();
    }
    expect(p.seen).toHaveLength(0);
    expect(r.logs.every((l) => l.reason === 'origin')).toBe(true);
  });

  it('echoes only the allowed origin, and answers preflight only for it', async () => {
    const r = rig({ nebius: okProvider().call });
    const ok = await send(r);
    expect(ok.headers.get('Access-Control-Allow-Origin')).toBe(ORIGIN);
    expect(ok.headers.get('Vary')).toBe('Origin');
    const pre = (origin: string) =>
      handlePreflight(new Request('https://site.test/llm/v1/chat/completions', { method: 'OPTIONS', headers: { Origin: origin } }), r.deps.cfg);
    expect(pre(ORIGIN).status).toBe(204);
    expect(pre(ORIGIN).headers.get('Access-Control-Allow-Methods')).toContain('POST');
    expect(pre('https://evil.test').status).toBe(403);
  });
});

describe('ss_sid cookie (401)', () => {
  it('missing, forged and expired cookies are refused before anything else is spent', async () => {
    const p = okProvider();
    const r = rig({ nebius: p.call });
    const forged = await cookie(r.clock.t, `${SECRET}-other`);
    const expired = await cookie(r.clock.t - DAY - 5000);
    for (const ck of [null, 'ss_sid=garbage', forged, expired]) {
      const out = await send(r, undefined, { cookie: ck });
      expect(out.status).toBe(401);
      expect(out.text).toBe(COPY.session);
    }
    expect(p.seen).toHaveLength(0);
    expect((await r.core.health({ limits: r.deps.cfg.limits })).capUsed).toBe(0);
  });
});

describe('alias allowlist and body (400 / 413)', () => {
  const msgs = [{ role: 'user', content: 'x' }];

  it('refuses unknown aliases and raw model names, including prototype keys', async () => {
    const p = okProvider();
    const r = rig({ nebius: p.call });
    // 'nebius-test' is the real model behind ss-concierge: a client must not be able to name it.
    for (const model of ['gpt-4o', 'nebius-test', 'Qwen/Qwen3-235B-A22B', 'constructor', '__proto__', 'ss-writer', 'ss-planner', '', 42, null]) {
      expect((await send(r, { model, stream: true, messages: msgs })).status, String(model)).toBe(400);
    }
    expect(p.seen).toHaveLength(0);
  });

  it('refuses malformed bodies', async () => {
    const r = rig({ nebius: okProvider().call });
    const bad: unknown[] = [
      { model: 'ss-concierge', stream: true, messages: [] },
      { model: 'ss-concierge', stream: true, messages: 'hi' },
      { model: 'ss-concierge', stream: true, messages: [{ role: 'root', content: 'x' }] },
      { model: 'ss-concierge', stream: true, messages: ['x'] },
      { model: 'ss-concierge', messages: msgs },
      { model: 'ss-concierge', stream: false, messages: msgs },
      { model: 'ss-concierge', stream: true, messages: msgs, tools: 'nope' },
      { model: 'ss-concierge', stream: true, messages: msgs, tools: [1] },
      [],
      'text',
    ];
    for (const b of bad) expect((await send(r, b)).status, JSON.stringify(b)).toBe(400);
    expect((await send(r, undefined, { raw: '{not json' })).status).toBe(400);
  });

  it('413 over 64 KB, by real size and by declared Content-Length', async () => {
    const p = okProvider();
    const r = rig({ nebius: p.call });
    const big = { model: 'ss-concierge', stream: true, messages: [{ role: 'user', content: 'x'.repeat(64 * 1024) }] };
    expect((await send(r, big)).status).toBe(413);
    expect((await send(r, undefined, { headers: { 'Content-Length': '99999' } })).status).toBe(413);
    expect(p.seen).toHaveLength(0);
    const justUnder = { model: 'ss-concierge', stream: true, messages: [{ role: 'user', content: 'x'.repeat(60 * 1024) }] };
    expect((await send(r, justUnder)).status).toBe(200);
  });
});

describe('limits (429 text/plain "Questions are busy")', () => {
  const busy = (out: Out) => {
    expect(out.status).toBe(429);
    expect(out.headers.get('Content-Type')).toMatch(/^text\/plain/); // llm.js:138 shows it to the visitor
    expect(out.text).toBe('Questions are busy');
  };

  it('per visitor per minute: the 7th request in a minute', async () => {
    const p = okProvider();
    const r = rig({ nebius: p.call });
    const ck = await cookie(r.clock.t);
    for (let i = 0; i < 6; i++) expect((await send(r, undefined, { cookie: ck })).status).toBe(200);
    busy(await send(r, undefined, { cookie: ck }));
    expect(p.seen).toHaveLength(6);
    expect(r.logs.at(-1)).toMatchObject({ status: 429, reason: 'visitor-min' });
  });

  it('per visitor per day', async () => {
    const r = rig({ nebius: okProvider().call }, { SS_PER_VISITOR_DAY: '2' });
    const ck = await cookie(r.clock.t);
    await send(r, undefined, { cookie: ck });
    await send(r, undefined, { cookie: ck });
    busy(await send(r, undefined, { cookie: ck }));
    expect(r.logs.at(-1)?.reason).toBe('visitor-day');
  });

  it('per hashed IP: a second visitor on the same IP, not a different IP', async () => {
    const r = rig({ nebius: okProvider().call }, { SS_PER_VISITOR_MIN: '1', SS_PER_IP_MULT: '1' });
    expect((await send(r, undefined, { cookie: await cookie(r.clock.t) })).status).toBe(200);
    busy(await send(r, undefined, { cookie: await cookie(r.clock.t) })); // new cookie, same IP
    expect(r.logs.at(-1)?.reason).toBe('ip');
    expect((await send(r, undefined, { cookie: await cookie(r.clock.t), ip: '198.51.100.9' })).status).toBe(200);
  });

  it('global daily cap', async () => {
    const r = rig({ nebius: okProvider().call }, { SS_GLOBAL_DAILY_CAP: '2', SS_PER_IP_MULT: '20' });
    expect((await send(r, undefined, { cookie: await cookie(r.clock.t) })).status).toBe(200);
    expect((await send(r, undefined, { cookie: await cookie(r.clock.t) })).status).toBe(200);
    busy(await send(r, undefined, { cookie: await cookie(r.clock.t) }));
    expect(r.logs.at(-1)?.reason).toBe('global');
  });

  it('a limiter outage fails closed (503) and spends nothing', async () => {
    const p = okProvider();
    const r = rig({ nebius: p.call });
    r.deps.limiter = { ...r.deps.limiter, begin: () => Promise.reject(new Error('do down')) };
    expect((await send(r)).status).toBe(503);
    expect(p.seen).toHaveLength(0);
  });
});

describe('queue (8 s) for a provider slot', () => {
  it('429 when no slot frees within SS_QUEUE_MS; the provider is not called', async () => {
    const p = okProvider();
    const r = rig({ nebius: p.call }, { SS_PROVIDER_RPM: '1' });
    expect((await send(r)).status).toBe(200);
    expect((await send(r)).status).toBe(429);
    expect(r.logs.at(-1)).toMatchObject({ status: 429, reason: 'queue' });
    expect(p.seen).toHaveLength(1);
  });

  it('waits for a slot that frees inside the window, then succeeds', async () => {
    const p = okProvider();
    const r = rig({ nebius: p.call }, { SS_PROVIDER_RPM: '1' });
    expect((await send(r)).status).toBe(200);
    r.clock.t += 55_000; // next start is 5 s away, queue is 8 s
    const t = r.clock.t;
    expect((await send(r)).status).toBe(200);
    expect(r.clock.t).toBe(t + 5_000);
    expect(p.seen).toHaveLength(2);
  });

  it('SS_QUEUE_MS shortens the window', async () => {
    const r = rig({ nebius: okProvider().call }, { SS_PROVIDER_RPM: '1', SS_QUEUE_MS: '4000' });
    await send(r);
    r.clock.t += 55_000;
    expect((await send(r)).status).toBe(429); // needs 5 s, allowed 4 s
  });
});

describe('unavailable providers (503)', () => {
  it('no configured provider, or every provider failing, gives the generic 503', async () => {
    const none = await send(rig({}));
    expect(none.status).toBe(503);
    expect(none.text).toBe(COPY.unavailable);
    const bad = rig({ nebius: statusProvider(500).call, 'workers-ai': statusProvider(500).call });
    expect((await send(bad)).status).toBe(503);
  });
});
