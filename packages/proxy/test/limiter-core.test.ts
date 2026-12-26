import { describe, expect, it } from 'vitest';
import { LimiterCore } from '../src/limiter-core';
import type { Limits } from '../src/types';
import { FakeClock } from './helpers';

const BASE: Limits = { perMin: 6, perDay: 60, ipMult: 3, cap: 800, rpm: 100, breakerMs: 60_000, breakerFails: 3 };
const mk = () => {
  const clock = new FakeClock();
  return { clock, core: new LimiterCore(clock) };
};
const V = (n: number) => `${n}`.padStart(16, '0'); // 16-hex-style ids

describe('admission counters', () => {
  it('per visitor per minute: the 7th request in a minute is refused, the window then slides', async () => {
    const { clock, core } = mk();
    for (let i = 0; i < 6; i++) expect(await core.begin({ visitor: V(1), ip: V(9), limits: { ...BASE, ipMult: 100 } })).toEqual({ ok: true });
    expect(await core.begin({ visitor: V(1), ip: V(9), limits: { ...BASE, ipMult: 100 } })).toEqual({ ok: false, reason: 'visitor-min' });
    clock.t += 60_000;
    expect(await core.begin({ visitor: V(1), ip: V(9), limits: { ...BASE, ipMult: 100 } })).toEqual({ ok: true });
  });

  it('per visitor per day, and the day counter resets at the UTC day boundary', async () => {
    const { clock, core } = mk();
    const l = { ...BASE, perMin: 100, perDay: 3, ipMult: 100 };
    for (let i = 0; i < 3; i++) expect((await core.begin({ visitor: V(1), ip: V(9), limits: l })).ok).toBe(true);
    expect(await core.begin({ visitor: V(1), ip: V(9), limits: l })).toEqual({ ok: false, reason: 'visitor-day' });
    clock.t += 86_400_000;
    expect((await core.begin({ visitor: V(1), ip: V(9), limits: l })).ok).toBe(true);
  });

  it('per hashed IP, across visitors who each stay under their own limit', async () => {
    const { core } = mk();
    const l = { ...BASE, perMin: 2, ipMult: 1 };
    expect((await core.begin({ visitor: V(1), ip: V(9), limits: l })).ok).toBe(true);
    expect((await core.begin({ visitor: V(2), ip: V(9), limits: l })).ok).toBe(true);
    expect(await core.begin({ visitor: V(3), ip: V(9), limits: l })).toEqual({ ok: false, reason: 'ip' });
    expect((await core.begin({ visitor: V(3), ip: V(8), limits: l })).ok).toBe(true); // other IP is fine
  });

  it('global daily cap', async () => {
    const { core } = mk();
    const l = { ...BASE, cap: 2 };
    expect((await core.begin({ visitor: V(1), ip: V(1), limits: l })).ok).toBe(true);
    expect((await core.begin({ visitor: V(2), ip: V(2), limits: l })).ok).toBe(true);
    expect(await core.begin({ visitor: V(3), ip: V(3), limits: l })).toEqual({ ok: false, reason: 'global' });
  });

  it('a refused request moves no counter', async () => {
    const { core } = mk();
    const l = { ...BASE, perMin: 1 };
    await core.begin({ visitor: V(1), ip: V(1), limits: l });
    for (let i = 0; i < 5; i++) await core.begin({ visitor: V(1), ip: V(1), limits: l });
    expect((await core.health({ limits: l })).capUsed).toBe(1);
  });

  it('state survives a JSON snapshot round trip (what the Durable Object persists)', async () => {
    const { clock, core } = mk();
    const l = { ...BASE, perMin: 1 };
    await core.begin({ visitor: V(1), ip: V(1), limits: l });
    const revived = new LimiterCore(clock, JSON.parse(JSON.stringify(core.snapshot())));
    expect(await revived.begin({ visitor: V(1), ip: V(1), limits: l })).toEqual({ ok: false, reason: 'visitor-min' });
  });
});

describe('provider slot and 8 s queue', () => {
  it('fails fast when the next free start is beyond the queue deadline, and does not wait', async () => {
    const { clock, core } = mk();
    const l = { ...BASE, rpm: 1 };
    const t0 = clock.t;
    expect(await core.slot({ provider: 'nebius', queueMs: 8000, limits: l })).toBe('ok');
    expect(await core.slot({ provider: 'nebius', queueMs: 8000, limits: l })).toBe('busy');
    expect(clock.t).toBe(t0); // no sleeping: no slot could appear within 8 s
  });

  it('waits when a start frees up inside the queue window, then gets the slot', async () => {
    const { clock, core } = mk();
    const l = { ...BASE, rpm: 2 };
    const t0 = clock.t;
    await core.slot({ provider: 'nebius', queueMs: 8000, limits: l });
    clock.t += 55_000;
    await core.slot({ provider: 'nebius', queueMs: 8000, limits: l });
    expect(await core.slot({ provider: 'nebius', queueMs: 8000, limits: l })).toBe('ok'); // waits 5 s
    expect(clock.t).toBe(t0 + 60_000);
  });

  it('gives up when the wait is longer than SS_QUEUE_MS, and each provider has its own window', async () => {
    const { clock, core } = mk();
    const l = { ...BASE, rpm: 1 };
    await core.slot({ provider: 'nebius', queueMs: 4000, limits: l });
    clock.t += 55_000;
    expect(await core.slot({ provider: 'nebius', queueMs: 4000, limits: l })).toBe('busy'); // needs 5 s
    expect(await core.slot({ provider: 'workers-ai', queueMs: 4000, limits: l })).toBe('ok');
  });
});

describe('circuit breaker', () => {
  const fail = (core: LimiterCore, n = 1, limits = BASE) => Promise.all(Array.from({ length: n }, () => core.report({ provider: 'nebius', ok: false, limits })));
  const slot = (core: LimiterCore) => core.slot({ provider: 'nebius', queueMs: 8000, limits: BASE });

  it('opens after 3 consecutive failures and skips the provider for 60 s', async () => {
    const { clock, core } = mk();
    await fail(core, 2);
    expect(await slot(core)).toBe('ok');
    await fail(core);
    expect((await core.health({ limits: BASE })).breaker['nebius']).toBe('open');
    expect(await slot(core)).toBe('open');
    clock.t += 59_999;
    expect(await slot(core)).toBe('open');
  });

  it('a success between failures resets the count', async () => {
    const { core } = mk();
    await fail(core, 2);
    await core.report({ provider: 'nebius', ok: true, limits: BASE });
    await fail(core, 2);
    expect(await slot(core)).toBe('ok');
  });

  it('half-open lets exactly one probe through; a failed probe re-opens for a full window', async () => {
    const { clock, core } = mk();
    await fail(core, 3);
    clock.t += 60_000;
    expect((await core.health({ limits: BASE })).breaker['nebius']).toBe('half-open');
    expect(await slot(core)).toBe('ok'); // the probe
    expect(await slot(core)).toBe('open'); // a second request while the probe is out
    await fail(core); // probe failed
    expect((await core.health({ limits: BASE })).breaker['nebius']).toBe('open');
    clock.t += 59_999;
    expect(await slot(core)).toBe('open');
    clock.t += 1;
    expect(await slot(core)).toBe('ok');
  });

  it('a successful probe closes the breaker', async () => {
    const { clock, core } = mk();
    await fail(core, 3);
    clock.t += 60_000;
    expect(await slot(core)).toBe('ok');
    await core.report({ provider: 'nebius', ok: true, limits: BASE });
    expect((await core.health({ limits: BASE })).breaker['nebius']).toBe('closed');
    expect(await slot(core)).toBe('ok');
    expect(await slot(core)).toBe('ok');
  });

  it('a probe that never reports back does not wedge the breaker', async () => {
    const { clock, core } = mk();
    await fail(core, 3);
    clock.t += 60_000;
    expect(await slot(core)).toBe('ok'); // probe claimed, worker "dies"
    clock.t += 60_000;
    expect(await slot(core)).toBe('ok'); // claim expired after one more window
  });

  it('a request that times out in the queue never holds the half-open probe', async () => {
    const { clock, core } = mk();
    // breakerMs 30 s < the 60 s start window, so the gate can still be full when the breaker is half-open.
    const l = { ...BASE, rpm: 1, breakerMs: 30_000 };
    expect(await core.slot({ provider: 'nebius', queueMs: 8000, limits: l })).toBe('ok'); // fills the gate
    await fail(core, 3, l);
    clock.t += 30_000;
    expect((await core.health({ limits: l })).breaker['nebius']).toBe('half-open');
    expect(await core.slot({ provider: 'nebius', queueMs: 8000, limits: l })).toBe('busy'); // next start is 30 s away
    expect(core.snapshot().breakers['nebius']?.probeAt).toBeNull();
  });
});
