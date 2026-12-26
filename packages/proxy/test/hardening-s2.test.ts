// Security review 13, findings S2-1 .. S2-6 (scratchpad/reports/13-a937bc8a799158335.txt).
// Each test below was written to fail against commit 7d58ed8 before its fix, except S2-4 and
// S2-5, which pin behaviour that was already correct but unpinned (mutation-checked instead).
import { describe, expect, it } from 'vitest';
import { COPY } from '../src/copy';
import { handleChat } from '../src/handler';
import { LimiterCore } from '../src/limiter-core';
import type { LimiterState } from '../src/limiter-core';
import { sanitize } from '../src/log';
import { readBody } from '../src/request';
import { issueSession, verifySession } from '../src/session';
import type { LogEntry, Limits } from '../src/types';
import {
  FakeClock, SECRET, chatRequest, cookie, fake, midStreamFailProvider, okProvider, rig, sseResponse,
  statusProvider, textFrame,
} from './helpers';

const BASE: Limits = { perMin: 6, perDay: 60, ipMult: 3, cap: 800, rpm: 100, breakerMs: 60_000, breakerFails: 3 };
const id = (n: number) => n.toString(16).padStart(16, '0');
const count = (core: LimiterCore) => ({
  visitors: Object.keys(core.snapshot().visitors).length,
  ips: Object.keys(core.snapshot().ips).length,
});

describe('S2-1 limiter state is bounded', () => {
  it('refused requests create no visitor or IP entries (global cap)', async () => {
    const core = new LimiterCore(new FakeClock());
    const l = { ...BASE, cap: 5 };
    for (let i = 0; i < 5; i++) expect((await core.begin({ visitor: id(i), ip: id(1000 + i), limits: l })).ok).toBe(true);
    for (let i = 0; i < 300; i++) {
      expect(await core.begin({ visitor: id(5000 + i), ip: id(9000 + i), limits: l })).toEqual({ ok: false, reason: 'global' });
    }
    expect(count(core)).toEqual({ visitors: 5, ips: 5 });
  });

  it('a request refused by one limit creates no entry for the other identity', async () => {
    const core = new LimiterCore(new FakeClock());
    const l = { ...BASE, perMin: 1 };
    await core.begin({ visitor: id(1), ip: id(100), limits: l });
    // Same visitor, a brand new IP: refused by visitor-min, so the new IP must not be remembered.
    expect(await core.begin({ visitor: id(1), ip: id(101), limits: l })).toEqual({ ok: false, reason: 'visitor-min' });
    // New visitor on the saturated IP (ipMult 1): refused by ip, so the new visitor must not be remembered.
    const tight = { ...l, ipMult: 1 };
    expect(await core.begin({ visitor: id(2), ip: id(100), limits: tight })).toEqual({ ok: false, reason: 'ip' });
    expect(count(core)).toEqual({ visitors: 1, ips: 1 });
  });

  it('entries never exceed the global cap even if restored state is already full', async () => {
    const full: LimiterState = { day: Math.floor(1_800_000_000_000 / 86_400_000), global: 0, visitors: {}, ips: {}, starts: {}, breakers: {} };
    for (let i = 0; i < 3; i++) full.visitors[id(i)] = { n: 0, hits: [] };
    const core = new LimiterCore(new FakeClock(), full);
    const l = { ...BASE, cap: 3 };
    expect((await core.begin({ visitor: id(99), ip: id(99), limits: l })).ok).toBe(false); // at the bound: refuse
    expect((await core.begin({ visitor: id(1), ip: id(99), limits: l })).ok).toBe(true); // an existing visitor is fine
    expect(Object.keys(core.snapshot().visitors).length).toBe(3);
  });
});

describe('S2-2 the body cap is enforced while streaming', () => {
  const CAP = 64 * 1024;
  const CHUNK = 16 * 1024;
  function endless(totalBytes: number) {
    const st = { pulled: 0, cancelled: false };
    const body = new ReadableStream<Uint8Array>({
      pull(c) {
        if (st.pulled >= totalBytes) return c.close();
        c.enqueue(new Uint8Array(CHUNK).fill(97));
        st.pulled += CHUNK;
      },
      cancel() { st.cancelled = true; },
    });
    return { st, body };
  }
  const post = (body: ReadableStream<Uint8Array>, headers: Record<string, string> = {}) =>
    new Request('https://site.test/x', { method: 'POST', body, headers, duplex: 'half' } as RequestInit);

  it('stops reading near the cap and cancels the upload (no Content-Length)', async () => {
    const { st, body } = endless(4 * 1024 * 1024);
    expect(await readBody(post(body), CAP)).toBeNull();
    expect(st.pulled).toBeLessThanOrEqual(CAP + 3 * CHUNK); // cap plus a little backpressure slack, not 4 MiB
    expect(st.cancelled).toBe(true);
  });

  it('the same through the handler: 413 after reading about 64 KB', async () => {
    const r = rig({ nebius: okProvider().call });
    const { st, body } = endless(4 * 1024 * 1024);
    const req = new Request('https://site.test/llm/v1/chat/completions', {
      method: 'POST', body, duplex: 'half',
      headers: { Origin: 'https://site.test', Cookie: await cookie(r.clock.t), 'Content-Type': 'application/json' },
    } as RequestInit);
    expect((await handleChat(req, r.deps)).status).toBe(413);
    expect(st.pulled).toBeLessThanOrEqual(CAP + 3 * CHUNK);
  });

  it('still reads a chunked body under the cap, including a multi-byte character split across chunks', async () => {
    const bytes = new TextEncoder().encode('{"k":"h\u00e9llo \u20ac"}'); // é and € are multi-byte
    const cut = bytes.indexOf(0xc3) + 1; // split inside é
    const body = new ReadableStream<Uint8Array>({
      start(c) { c.enqueue(bytes.slice(0, cut)); c.enqueue(bytes.slice(cut)); c.close(); },
    });
    expect(await readBody(post(body), CAP)).toBe('{"k":"h\u00e9llo \u20ac"}');
  });

  it('a body of exactly the cap is allowed; one byte more is not', async () => {
    const mk = (n: number) => post(new ReadableStream<Uint8Array>({ start(c) { c.enqueue(new Uint8Array(n).fill(97)); c.close(); } }));
    expect(await readBody(mk(CAP), CAP)).toHaveLength(CAP);
    expect(await readBody(mk(CAP + 1), CAP)).toBeNull();
  });
});

describe('S2-3 IPv6 clients share one per-IP bucket per /64', () => {
  const run = async (ips: string[], env = { SS_PER_VISITOR_MIN: '1', SS_PER_IP_MULT: '1' }) => {
    const r = rig({ nebius: okProvider().call }, env);
    const out: number[] = [];
    for (const ip of ips) {
      const res = await handleChat(await chatRequest(r.clock, undefined, { cookie: await cookie(r.clock.t), ip }), r.deps);
      await res.text();
      out.push(res.status);
    }
    return { out, r };
  };

  it('two addresses in the same /64 count as one client', async () => {
    const { out, r } = await run(['2001:db8:1:2::1', '2001:db8:1:2:ffff:abcd:1234:9']);
    expect(out).toEqual([200, 429]);
    expect(r.logs.at(-1)?.reason).toBe('ip');
  });

  it('different /64s are different clients; different IPv4 addresses stay different', async () => {
    expect((await run(['2001:db8:1:2::1', '2001:db8:1:3::1'])).out).toEqual([200, 200]);
    expect((await run(['203.0.113.1', '203.0.113.2'])).out).toEqual([200, 200]);
    expect((await run(['203.0.113.1', '203.0.113.1'])).out).toEqual([200, 429]);
  });
});

describe('S2-4 provider error text never reaches the visitor', () => {
  const LEAK = 'UPSTREAM-SECRET-DETAIL-5523';

  it('503 after every provider fails carries only our copy, and no upstream header', async () => {
    const a = fake(() => new Response(`${LEAK} key=AIzaSyFAKE`, { status: 500, headers: { 'X-Upstream-Secret': LEAK, 'Set-Cookie': 'p=1' } }));
    const b = fake(() => new Response(JSON.stringify({ error: { message: LEAK } }), { status: 429, headers: { 'Content-Type': 'application/json' } }));
    const r = rig({ nebius: a.call, 'workers-ai': b.call });
    const res = await handleChat(await chatRequest(r.clock), r.deps);
    const text = await res.text();
    expect(res.status).toBe(503);
    expect(text).toBe(COPY.unavailable);
    expect([...res.headers.entries()].join('|')).not.toContain(LEAK);
    expect(res.headers.get('Set-Cookie')).toBeNull();
    expect(res.headers.get('Content-Type')).toMatch(/^text\/plain/);
  });

  it('a successful fallback answer after a failed primary shows no trace of the primary failure', async () => {
    const r = rig({ nebius: fake(() => new Response(LEAK, { status: 500, headers: { 'X-Upstream-Secret': LEAK } })).call, 'workers-ai': okProvider('fine').call });
    const res = await handleChat(await chatRequest(r.clock), r.deps);
    expect(await res.text()).not.toContain(LEAK);
    expect([...res.headers.entries()].join('|')).not.toContain(LEAK);
  });

  it('a 200 stream does not forward the provider headers, and a mid-stream error frame is static copy', async () => {
    const ok = fake(() => {
      const res = sseResponse([textFrame('x'), 'data: [DONE]\n\n']);
      res.headers.set('X-Upstream-Secret', LEAK);
      res.headers.set('Set-Cookie', 'p=1');
      return res;
    });
    const r1 = rig({ nebius: ok.call });
    const res1 = await handleChat(await chatRequest(r1.clock), r1.deps);
    await res1.text();
    expect([...res1.headers.entries()].join('|')).not.toContain(LEAK);
    expect(res1.headers.get('Set-Cookie')).toBeNull();

    const r2 = rig({ nebius: midStreamFailProvider().call });
    const res2 = await handleChat(await chatRequest(r2.clock), r2.deps);
    let text = '';
    try { text = await res2.text(); } catch { /* the stream errors after the frame */ }
    const reader = (await handleChat(await chatRequest(r2.clock, undefined, { cookie: await cookie(r2.clock.t) }), r2.deps)).body?.getReader();
    const chunks: string[] = [];
    try { for (let x = await reader?.read(); x && !x.done; x = await reader?.read()) chunks.push(new TextDecoder().decode(x.value)); } catch { /* expected */ }
    expect(chunks.join('')).toContain(COPY.streamError);
    expect(chunks.join('') + text).not.toContain('provider died'); // the provider's own error message
  });

  it('a provider that errors with text still yields only the copy through the 429 path', async () => {
    const r = rig({ nebius: statusProvider(500).call });
    const res = await handleChat(await chatRequest(r.clock), r.deps);
    expect(await res.text()).not.toContain('upstream says no');
  });
});

describe('S2-5 the signed issue time cannot be tampered with', () => {
  const T = 1_800_000_000_000;
  const split = (t: string) => {
    const dot = t.lastIndexOf('.');
    const [rand, iat] = t.slice(0, dot).split('~') as [string, string];
    return { rand, iat, sig: t.slice(dot + 1) };
  };

  it('rewriting the time to look newer revives nothing: an expired token stays expired', async () => {
    const old = await issueSession(SECRET, T - 2 * 86_400_000);
    const p = split(old);
    const forged = `${p.rand}~${Math.floor(T / 1000).toString(36)}.${p.sig}`;
    expect(await verifySession(old, SECRET, T, 86_400)).toBeNull();
    expect(await verifySession(forged, SECRET, T, 86_400)).toBeNull();
  });

  it('rewriting the time to look older, or removing it, invalidates a fresh token', async () => {
    const fresh = await issueSession(SECRET, T);
    expect(await verifySession(fresh, SECRET, T, 86_400)).toBeTruthy();
    const p = split(fresh);
    expect(await verifySession(`${p.rand}~${Math.floor((T - 1000) / 1000).toString(36)}.${p.sig}`, SECRET, T, 86_400)).toBeNull();
    expect(await verifySession(`${p.rand}.${p.sig}`, SECRET, T, 86_400)).toBeNull();
    expect(await verifySession(`${p.rand}~.${p.sig}`, SECRET, T, 86_400)).toBeNull();
    expect(await verifySession(`${p.rand}~zzzzzzzzzzzz.${p.sig}`, SECRET, T, 86_400)).toBeNull();
  });
});

describe('S2-6 log fields come from closed sets', () => {
  const base: LogEntry = { event: 'chat', ts: 1, status: 200, latencyMs: 5 };
  const IP4 = '203.0.113.77';
  const IP6 = '2001:db8::1';
  const KEY = 'AIzaSyDUMMYKEYDUMMYKEYDUMMYKEY1234567';
  const B64 = 'dGhpcy1pcy1hLWNvb2tpZS12YWx1ZS1sb29rcy1saWtl';
  const dirty = (field: string, value: string) => sanitize({ ...base, [field]: value } as unknown as LogEntry) as Record<string, unknown>;

  it.each(['alias', 'provider', 'outcome', 'reason', 'visitor', 'event'])('%s drops IPs and key-shaped strings', (field) => {
    for (const v of [IP4, IP6, KEY, B64, 'ss_sid=abc.def', 'Bearer abc', 'free text', '']) {
      expect(dirty(field, v)[field], `${field}=${v}`).toBeUndefined();
    }
  });

  it('accepts exactly the documented values', () => {
    const good: LogEntry = {
      ...base, alias: 'ss-concierge', provider: 'workers-ai', visitor: 'abcdef0123456789',
      outcome: 'stream_error', reason: 'visitor-min', attempts: 2, providerStatus: 503, tokensIn: 10, tokensOut: null,
    };
    expect(sanitize(good)).toEqual(good);
    for (const p of ['anthropic', 'workers-ai', 'nebius', 'nvidia', 'mock']) expect(dirty('provider', p)['provider']).toBe(p);
    for (const o of ['ok', 'stream_error', 'client_abort']) expect(dirty('outcome', o)['outcome']).toBe(o);
    for (const r of ['origin', 'cookie', 'size', 'json', 'alias', 'messages', 'tools', 'stream', 'visitor-min', 'visitor-day', 'ip', 'global', 'limiter', 'queue', 'providers']) {
      expect(dirty('reason', r)['reason']).toBe(r);
    }
  });

  it('only a 16-hex string is a visitor, and aliases other than the allowlist are dropped', () => {
    expect(dirty('visitor', 'ABCDEF0123456789')['visitor']).toBeUndefined();
    expect(dirty('visitor', 'abcdef012345678')['visitor']).toBeUndefined();
    expect(dirty('alias', 'gpt-4o')['alias']).toBeUndefined();
  });

  it('numbers must be non-negative integers in a sane range', () => {
    const bad = sanitize({ ...base, status: Number.NaN, latencyMs: -1, tokensIn: 1.5, tokensOut: Number.POSITIVE_INFINITY, attempts: 99 } as LogEntry);
    expect(Object.keys(bad).sort()).toEqual(['event', 'ts']);
  });
});
