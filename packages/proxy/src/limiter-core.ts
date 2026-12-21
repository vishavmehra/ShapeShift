// Limiter logic, pure and clock-injected. The Durable Object (limiter-do.ts) is a thin shell
// around this class; local dev and tests run it in memory.
//
// Holds, in one JSON-serialisable state: per-visitor and per-IP counters (hashed ids only),
// the global daily count, per-provider start windows (the "slot") and breaker state.
import { breakerAllow, breakerFailure, breakerSuccess, breakerView, freshBreaker } from './breaker';
import type { BreakerState } from './breaker';
import { DAY_MS, MINUTE_MS } from './config';
import type { BeginResult, BreakerView, LimiterHealth, Limits, ProviderId, SlotResult } from './types';

export interface Clock {
  now(): number;
  sleep(ms: number): Promise<void>;
}
export const realClock: Clock = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
};

interface Bucket {
  n: number; // requests today
  hits: number[]; // request times in the last minute (sliding window)
}
export interface LimiterState {
  day: number;
  global: number;
  visitors: Record<string, Bucket>;
  ips: Record<string, Bucket>;
  starts: Record<string, number[]>;
  breakers: Record<string, BreakerState>;
}

const emptyState = (): LimiterState => ({
  day: -1, global: 0, visitors: {}, ips: {}, starts: {}, breakers: {},
});

// ponytail: the whole state is one blob, rewritten per mutation. Fine for hackathon traffic;
// move counters to SQL rows (ctx.storage.sql) if the visitor map ever nears the value-size limit.
export class LimiterCore {
  private s: LimiterState;
  constructor(private clock: Clock, state?: LimiterState) {
    this.s = state ?? emptyState();
  }

  snapshot(): LimiterState {
    return this.s;
  }

  private roll(now: number): void {
    const day = Math.floor(now / DAY_MS); // UTC day; counters (and so retention) reset daily
    if (day === this.s.day) return;
    this.s = { ...emptyState(), day, starts: this.s.starts, breakers: this.s.breakers };
  }

  private bucket(map: Record<string, Bucket>, id: string, now: number): Bucket {
    const b = (map[id] ??= { n: 0, hits: [] });
    b.hits = b.hits.filter((t) => now - t < MINUTE_MS);
    return b;
  }

  // Rate check: all four limits are tested first, counters move only if every one passes.
  async begin(a: { visitor: string; ip: string; limits: Limits }): Promise<BeginResult> {
    const now = this.clock.now();
    this.roll(now);
    const { limits: l } = a;
    const v = this.bucket(this.s.visitors, a.visitor, now);
    const p = this.bucket(this.s.ips, a.ip, now);
    if (this.s.global >= l.cap) return { ok: false, reason: 'global' };
    if (v.hits.length >= l.perMin) return { ok: false, reason: 'visitor-min' };
    if (v.n >= l.perDay) return { ok: false, reason: 'visitor-day' };
    if (p.hits.length >= l.perMin * l.ipMult || p.n >= l.perDay * l.ipMult) return { ok: false, reason: 'ip' };
    v.hits.push(now); v.n += 1;
    p.hits.push(now); p.n += 1;
    this.s.global += 1;
    return { ok: true };
  }

  private breaker(p: ProviderId): BreakerState {
    return (this.s.breakers[p] ??= freshBreaker());
  }

  // Queue: wait up to queueMs for a provider start (rpm per rolling minute), then give up.
  // A request fails fast when the next free start is already beyond its deadline: starts only
  // expire with time, so no slot could appear before the deadline anyway.
  // ponytail: waiters poll and are not FIFO; add a waiter queue if starvation shows up.
  private async acquireStart(p: ProviderId, queueMs: number, rpm: number): Promise<boolean> {
    const deadline = this.clock.now() + queueMs;
    for (;;) {
      const now = this.clock.now();
      const w = (this.s.starts[p] = (this.s.starts[p] ?? []).filter((t) => now - t < MINUTE_MS));
      if (w.length < rpm) {
        w.push(now);
        return true;
      }
      const wait = (w[w.length - rpm] ?? now) + MINUTE_MS - now;
      if (now + wait > deadline) return false;
      await this.clock.sleep(wait);
    }
  }

  async slot(a: { provider: ProviderId; queueMs: number; limits: Limits }): Promise<SlotResult> {
    const { provider, limits: l } = a;
    if (!breakerAllow(this.breaker(provider), this.clock.now(), l.breakerMs, false)) return 'open';
    if (!(await this.acquireStart(provider, a.queueMs, l.rpm))) return 'busy';
    // The half-open probe is claimed only now, so a request that timed out in the queue never holds it.
    return breakerAllow(this.breaker(provider), this.clock.now(), l.breakerMs, true) ? 'ok' : 'open';
  }

  async report(a: { provider: ProviderId; ok: boolean; limits: Limits }): Promise<void> {
    const b = this.breaker(a.provider);
    if (a.ok) breakerSuccess(b);
    else breakerFailure(b, this.clock.now(), a.limits.breakerFails);
  }

  async health(a: { limits: Limits }): Promise<LimiterHealth> {
    const now = this.clock.now();
    this.roll(now);
    const breaker: Record<string, BreakerView> = {};
    for (const [p, b] of Object.entries(this.s.breakers)) breaker[p] = breakerView(b, now, a.limits.breakerMs);
    return { breaker, capUsed: this.s.global };
  }
}
