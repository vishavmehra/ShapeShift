// Test sessions (docs/user-testing.md §3.1, §7E, §7P; T-356, T-708): a page opened with ?ss_session=Pn gets a cookie marked `~t`, and the proxy holds
// that visitor to a separate, lower daily pool that still counts in the global one. The marker only lowers; the label is never kept.
import { describe, expect, it } from 'vitest';
import bannerSource from '../../core/src/debug/session-banner.ts?raw';
import type { DurableObjectStateLike } from '../src/cf-types';
import { ENV_VALUES, TEST_SESSION_CAP } from '../src/config';
import { handleChat } from '../src/handler';
import { LimiterCore } from '../src/limiter-core';
import type { LimiterState } from '../src/limiter-core';
import { Limiter, doLimiter, memoryLimiter } from '../src/limiter-do';
import { LOG_REASONS } from '../src/log';
import { isTestSessionUrl, isTestSid, issueSession, readCookie, verifySession, withSession } from '../src/session';
import type { Limits } from '../src/types';
import { FakeClock, SECRET, chatRequest, okProvider, rig, testConfig } from './helpers';

const T = 1_800_000_000_000;
const TTL = 86_400;
const DAY = 86_400_000;
const V = (n: number) => `${n}`.padStart(16, '0');
const BASE: Limits = { perMin: 100, perDay: 100, ipMult: 100, cap: 10, testCap: 3, rpm: 100, breakerMs: 60_000, breakerFails: 3 };
const link = (query: string) => new URL(`https://site.test/${query}`);

describe('the marker in the link', () => {
  it('only one ss_session of the form P and a number counts', () => {
    expect(isTestSessionUrl(link('?ss_session=P1'))).toBe(true);
    expect(isTestSessionUrl(link('?a=1&ss_session=P12&b=2'))).toBe(true);
    for (const q of ['', '?ss_session=', '?ss_session=P', '?ss_session=p3', '?ss_session=P3x', '?ss_session=3', '?ss_session=P1&ss_session=P2', '?ss_sessions=P1', '?SS_SESSION=P1']) {
      expect(isTestSessionUrl(link(q)), q).toBe(false);
    }
  });

  it('the grammar equals the one the core banner uses (a drift would mark pages the banner does not, or the reverse)', () => {
    expect(bannerSource).toContain("export const SESSION_PARAM = 'ss_session';");
    expect(bannerSource).toContain('const PARTICIPANT = /^P[0-9]+$/;');
    expect(bannerSource).toContain('all.length === 1');
  });
});

describe('the cookie', () => {
  it('a test cookie verifies and says so; a normal one does not', async () => {
    const test = await issueSession(SECRET, T, true);
    const plain = await issueSession(SECRET, T);
    const tid = await verifySession(test, SECRET, T + 1000, TTL);
    const pid = await verifySession(plain, SECRET, T + 1000, TTL);
    expect(tid && isTestSid(tid)).toBe(true);
    expect(pid && isTestSid(pid)).toBe(false);
  });

  it('the marker is signed: adding it to a normal cookie, or removing it from a test one, breaks the signature', async () => {
    const plain = await issueSession(SECRET, T);
    const dot = plain.lastIndexOf('.');
    expect(await verifySession(`${plain.slice(0, dot)}~t${plain.slice(dot)}`, SECRET, T, TTL)).toBeNull();
    const test = await issueSession(SECRET, T, true);
    const d = test.lastIndexOf('.');
    expect(await verifySession(`${test.slice(0, d - 2)}${test.slice(d)}`, SECRET, T, TTL)).toBeNull();
  });

  it('a test cookie expires after 24 h like any other', async () => {
    const test = await issueSession(SECRET, T, true);
    expect(await verifySession(test, SECRET, T + DAY, TTL)).toBeTruthy();
    expect(await verifySession(test, SECRET, T + DAY + 1500, TTL)).toBeNull();
  });

  it('the cookie carries no label: the P-number is not in it', async () => {
    const res = await withSession(new Request('https://site.test/?ss_session=P7424', { headers: { Accept: 'text/html' } }), new Response('<html></html>'), testConfig(), T);
    const set = res.headers.get('Set-Cookie') ?? '';
    expect(set).toContain('ss_sid=');
    expect(set).not.toContain('7424');
  });
});

describe('withSession with the marker', () => {
  const page = () => new Response('<html></html>', { headers: { 'Content-Type': 'text/html' } });
  const req = (url: string, h: Record<string, string> = {}) => new Request(url, { headers: { Accept: 'text/html', ...h } });
  const cfg = testConfig();
  const issued = async (res: Response) => {
    const token = readCookie((res.headers.get('Set-Cookie') ?? '').split(';')[0] ?? '');
    return token ? verifySession(token, SECRET, T, TTL) : null;
  };

  it('a new visitor on a test link gets a test cookie; on a normal link a normal one', async () => {
    const t = await issued(await withSession(req('https://site.test/?ss_session=P1'), page(), cfg, T));
    const n = await issued(await withSession(req('https://site.test/'), page(), cfg, T));
    expect(t && isTestSid(t)).toBe(true);
    expect(n && !isTestSid(n)).toBe(true);
  });

  it('a malformed marker is a normal visit', async () => {
    for (const q of ['?ss_session=P', '?ss_session=P1&ss_session=P2', '?ss_session=<script>']) {
      const id = await issued(await withSession(req(`https://site.test/${q}`), page(), cfg, T));
      expect(id && !isTestSid(id), q).toBe(true);
    }
  });

  it('a visitor with a normal cookie who opens a test link is moved to a test cookie; one who has it already is left alone', async () => {
    const plain = await issueSession(SECRET, T);
    const moved = await withSession(req('https://site.test/?ss_session=P2', { Cookie: `ss_sid=${plain}` }), page(), cfg, T);
    const id = await issued(moved);
    expect(id && isTestSid(id)).toBe(true);
    const test = await issueSession(SECRET, T, true);
    const kept = await withSession(req('https://site.test/?ss_session=P2', { Cookie: `ss_sid=${test}` }), page(), cfg, T);
    expect(kept.headers.get('Set-Cookie')).toBeNull();
  });

  it('a test cookie stays a test cookie on a later page without the marker (no new cookie)', async () => {
    const test = await issueSession(SECRET, T, true);
    const next = await withSession(req('https://site.test/rooms', { Cookie: `ss_sid=${test}` }), page(), cfg, T);
    expect(next.headers.get('Set-Cookie')).toBeNull();
  });
});

describe('the separate pool in the limiter', () => {
  it('test sessions stop at testCap with their own reason; normal visitors go on up to cap; the total never passes cap', async () => {
    const clock = new FakeClock();
    const core = new LimiterCore(clock);
    for (let i = 1; i <= 3; i++) expect(await core.begin({ visitor: V(i), ip: V(i), test: true, limits: BASE })).toEqual({ ok: true });
    expect(await core.begin({ visitor: V(4), ip: V(4), test: true, limits: BASE })).toEqual({ ok: false, reason: 'test-global' });
    // test requests count in the global pool: 3 used, 7 left for everybody else
    for (let i = 10; i < 17; i++) expect(await core.begin({ visitor: V(i), ip: V(i), limits: BASE })).toEqual({ ok: true });
    expect(await core.begin({ visitor: V(20), ip: V(20), limits: BASE })).toEqual({ ok: false, reason: 'global' });
    expect(await core.begin({ visitor: V(21), ip: V(21), test: true, limits: BASE })).toEqual({ ok: false, reason: 'global' });
  });

  it('a refused test request spends nothing, and a normal visitor is never blocked by a spent test pool', async () => {
    const core = new LimiterCore(new FakeClock());
    for (let i = 1; i <= 3; i++) await core.begin({ visitor: V(i), ip: V(i), test: true, limits: BASE });
    await core.begin({ visitor: V(4), ip: V(4), test: true, limits: BASE });
    expect(core.snapshot().global).toBe(3);
    expect(core.snapshot().testGlobal).toBe(3);
    expect(await core.begin({ visitor: V(5), ip: V(5), limits: BASE })).toEqual({ ok: true });
  });

  it('with no testCap the test pool is the global cap (no separate pool), and a testCap above cap is held to cap', async () => {
    const none = new LimiterCore(new FakeClock());
    const bare: Limits = { ...BASE };
    delete bare.testCap;
    for (let i = 1; i <= 10; i++) expect((await none.begin({ visitor: V(i), ip: V(i), test: true, limits: bare })).ok).toBe(true);
    expect(await none.begin({ visitor: V(11), ip: V(11), test: true, limits: bare })).toEqual({ ok: false, reason: 'global' });
    const high = new LimiterCore(new FakeClock());
    for (let i = 1; i <= 10; i++) await high.begin({ visitor: V(i), ip: V(i), test: true, limits: { ...BASE, testCap: 999 } });
    expect(await high.begin({ visitor: V(11), ip: V(11), test: true, limits: { ...BASE, testCap: 999 } })).toEqual({ ok: false, reason: 'global' });
  });

  it('the pool restarts with the UTC day; state saved before testGlobal existed is read as zero, never NaN', async () => {
    const clock = new FakeClock();
    const core = new LimiterCore(clock);
    for (let i = 1; i <= 3; i++) await core.begin({ visitor: V(i), ip: V(i), test: true, limits: BASE });
    clock.t += DAY;
    expect(await core.begin({ visitor: V(9), ip: V(9), test: true, limits: BASE })).toEqual({ ok: true });
    const old: LimiterState = { day: Math.floor(clock.t / DAY), global: 2, visitors: {}, ips: {}, starts: {}, breakers: {} };
    const restored = new LimiterCore(clock, old);
    expect(await restored.begin({ visitor: V(1), ip: V(1), test: true, limits: BASE })).toEqual({ ok: true });
    expect(restored.snapshot().testGlobal).toBe(1);
  });

  it('test requests count in the health figure like any other (capUsed)', async () => {
    const core = new LimiterCore(new FakeClock());
    await core.begin({ visitor: V(1), ip: V(1), test: true, limits: BASE });
    expect((await core.health({ limits: BASE })).capUsed).toBe(1);
  });

  it('the Durable Object client carries the marker', async () => {
    const clock = new FakeClock();
    const store = new Map<string, unknown>();
    const state: DurableObjectStateLike = {
      storage: {
        get: <U,>(k: string) => Promise.resolve(store.get(k) as U | undefined),
        put: (k: string, v: unknown) => (store.set(k, JSON.parse(JSON.stringify(v))), Promise.resolve()),
      },
      blockConcurrencyWhile: (fn) => fn(),
    };
    const obj = new Limiter(state, clock);
    const port = doLimiter({ idFromName: (n) => n, get: () => ({ fetch: (url, init) => obj.fetch(new Request(url, init)) }) }, { ...BASE, testCap: 1 });
    expect(await port.begin({ visitor: V(1), ip: V(1), test: true })).toEqual({ ok: true });
    expect(await port.begin({ visitor: V(2), ip: V(2), test: true })).toEqual({ ok: false, reason: 'test-global' });
    expect(await port.begin({ visitor: V(3), ip: V(3) })).toEqual({ ok: true });
  });
});

describe('the whole request', () => {
  const testCookie = async (clock: FakeClock) => `ss_sid=${await issueSession(SECRET, clock.t, true)}`;
  const chat = async (r: ReturnType<typeof rig>, ck?: string) => {
    const res = await handleChat(await chatRequest(r.clock, undefined, ck === undefined ? {} : { cookie: ck }), r.deps);
    await res.text();
    return res;
  };

  it('a test session is refused with 429 and a plain body once its pool is spent; a normal visitor still gets the provider', async () => {
    const p = okProvider();
    const r = rig({ nebius: p.call }, { SS_GLOBAL_DAILY_CAP: '5' });
    expect(r.deps.cfg.limits.testCap).toBe(5);
    r.deps.limiter = memoryLimiter(r.core, { ...r.deps.cfg.limits, testCap: 2 });
    for (let i = 0; i < 2; i++) expect((await chat(r, await testCookie(r.clock))).status).toBe(200);
    const refused = await chat(r, await testCookie(r.clock));
    expect(refused.status).toBe(429);
    expect(refused.headers.get('Content-Type')).toMatch(/^text\/plain/);
    expect(r.logs.at(-1)?.reason).toBe('test-global');
    expect(p.seen).toHaveLength(2);
    expect((await chat(r)).status).toBe(200);
    expect(p.seen).toHaveLength(3);
  });

  it('the log reason is in the closed set and no log line carries a test flag, a label or a cookie', async () => {
    expect(LOG_REASONS).toContain('test-global');
    const r = rig({ nebius: okProvider().call });
    await chat(r, await testCookie(r.clock));
    const line = JSON.stringify(r.logs);
    expect(line).not.toMatch(/ss_session|~t|ss_sid|test/i);
  });
});

describe('the cap value', () => {
  it('is the documented preview cap, never above the environment cap', () => {
    expect(TEST_SESSION_CAP).toBe(ENV_VALUES.preview.globalDailyCap);
    expect(testConfig({ SS_ENV: 'production' }).limits.testCap).toBe(ENV_VALUES.preview.globalDailyCap);
    expect(testConfig({ SS_ENV: 'preview' }).limits.testCap).toBe(ENV_VALUES.preview.globalDailyCap);
    expect(testConfig({ SS_ENV: 'local' }).limits.testCap).toBe(ENV_VALUES.local.globalDailyCap);
    expect(testConfig({ SS_GLOBAL_DAILY_CAP: '50' }).limits.testCap).toBe(50);
  });
});
