// The Durable Object shell and its client, with an in-memory stand-in for Cloudflare's state.
import { describe, expect, it } from 'vitest';
import type { DurableObjectNamespaceLike, DurableObjectStateLike } from '../src/cf-types';
import { Limiter, doLimiter } from '../src/limiter-do';
import type { Limits } from '../src/types';
import { FakeClock } from './helpers';

const LIMITS: Limits = { perMin: 1, perDay: 60, ipMult: 3, cap: 800, rpm: 10, breakerMs: 60_000, breakerFails: 3 };
const hex = (c: string) => c.repeat(16);

function fakeState(store = new Map<string, unknown>()): { state: DurableObjectStateLike; store: Map<string, unknown> } {
  return {
    store,
    state: {
      storage: {
        get: <T,>(k: string) => Promise.resolve(store.get(k) as T | undefined),
        put: (k: string, v: unknown) => {
          store.set(k, JSON.parse(JSON.stringify(v))); // structured clone, like real storage
          return Promise.resolve();
        },
      },
      blockConcurrencyWhile: (fn) => fn(),
    },
  };
}
const namespace = (obj: Limiter): DurableObjectNamespaceLike => ({
  idFromName: (n) => n,
  get: () => ({ fetch: (url, init) => obj.fetch(new Request(url, init)) }),
});

describe('Limiter Durable Object + client', () => {
  it('asks for the Asia-Pacific location hint every time it gets the stub (T-539)', async () => {
    const seen: unknown[] = [];
    const inner = new Limiter(fakeState().state, new FakeClock());
    const ns: DurableObjectNamespaceLike = {
      idFromName: (n) => n,
      get: (_id, options) => (seen.push(options), { fetch: (url, init) => inner.fetch(new Request(url, init)) }),
    };
    const port = doLimiter(ns, LIMITS);
    await port.begin({ visitor: hex('a'), ip: hex('b') });
    await port.health();
    expect(seen).toEqual([{ locationHint: 'apac' }, { locationHint: 'apac' }]);
  });


  it('serves begin / slot / report / health over fetch', async () => {
    const clock = new FakeClock();
    const port = doLimiter(namespace(new Limiter(fakeState().state, clock)), LIMITS);
    expect(await port.begin({ visitor: hex('a'), ip: hex('b') })).toEqual({ ok: true });
    expect(await port.begin({ visitor: hex('a'), ip: hex('b') })).toEqual({ ok: false, reason: 'visitor-min' });
    expect(await port.slot('nebius', 8000)).toBe('ok');
    for (let i = 0; i < 3; i++) await port.report('nebius', false);
    expect(await port.slot('nebius', 8000)).toBe('open');
    expect(await port.health()).toEqual({ breaker: { nebius: 'open' }, capUsed: 1 });
  });

  it('persists state: a new instance on the same storage keeps counters and breaker', async () => {
    const clock = new FakeClock();
    const { state, store } = fakeState();
    const first = doLimiter(namespace(new Limiter(state, clock)), LIMITS);
    await first.begin({ visitor: hex('a'), ip: hex('b') });
    for (let i = 0; i < 3; i++) await first.report('nebius', false);
    expect(store.has('state')).toBe(true);

    const revived = doLimiter(namespace(new Limiter(fakeState(store).state, clock)), LIMITS);
    expect(await revived.begin({ visitor: hex('a'), ip: hex('b') })).toEqual({ ok: false, reason: 'visitor-min' });
    expect(await revived.slot('nebius', 8000)).toBe('open');
  });

  it('refuses ids that are not 16 hex chars (raw ids or IPs must never reach the DO)', async () => {
    const port = doLimiter(namespace(new Limiter(fakeState().state, new FakeClock())), LIMITS);
    await expect(port.begin({ visitor: 'visitor-cookie-value', ip: hex('b') })).rejects.toThrow();
    await expect(port.begin({ visitor: hex('a'), ip: '203.0.113.77' })).rejects.toThrow();
  });

  it('answers 404 to unknown paths and 400 to non-POST or bad JSON', async () => {
    const obj = new Limiter(fakeState().state, new FakeClock());
    expect((await obj.fetch(new Request('https://limiter/nope', { method: 'POST', body: '{}' }))).status).toBe(404);
    expect((await obj.fetch(new Request('https://limiter/begin'))).status).toBe(400);
    expect((await obj.fetch(new Request('https://limiter/begin', { method: 'POST', body: 'x' }))).status).toBe(400);
  });

  // workerd constructs a Durable Object as `new Limiter(ctx, env)`: found by the local run (wrangler 4.176.0), where
  // the env object was taken for the clock and every call died with "this.clock.now is not a function".
  it('works when the runtime passes its env as the second constructor argument', async () => {
    const env = { LIMITER: 'a binding' };
    const port = doLimiter(namespace(new Limiter(fakeState().state, env)), LIMITS);
    expect((await port.health()).capUsed).toBe(0);
    expect((await port.begin({ visitor: hex('a'), ip: hex('b') })).ok).toBe(true);
    expect((await port.health()).capUsed).toBe(1);
  });
});
