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
  testGlobal?: number; // test sessions' own daily count (absent in state saved before it existed: read as 0)
  visitors: Record<string, Bucket>;
  ips: Record<string, Bucket>;
  starts: Record<string, number[]>;
  breakers: Record<string, BreakerState>;
}

const emptyState = (): LimiterState => ({
  day: -1, global: 0, testGlobal: 0, visitors: {}, ips: {}, starts: {}, breakers: {},
});

// ponytail: the whole state is one blob, rewritten per mutation. Fine for hackathon traffic;
// move counters to SQL rows (ctx.storage.sql) if the visitor map ever nears the value-size limit.
export class LimiterCore {
  private s: LimiterState;
  private dirty = false; // set when persisted state changed; the Durable Object writes only then
  constructor(private clock: Clock, state?: LimiterState) {
    this.s = state ?? emptyState();
  }

  snapshot(): LimiterState {
    return this.s;
  }

  // True once per change: reads, refusals and no-op reports leave it false (no storage write).
  takeDirty(): boolean {
    const d = this.dirty;
    this.dirty = false;
    return d;
  }

  private roll(now: number): void {
    const day = Math.floor(now / DAY_MS); // UTC day; counters (and so retention) reset daily
    if (day === this.s.day) return;
    this.s = { ...emptyState(), day, starts: this.s.starts, breakers: this.s.breakers };
    this.dirty = true;
  }

  // Read-only: an unknown id gives a detached empty bucket. Nothing is created until a request is admitted,
  // so refused traffic cannot grow the state (review 13, S2-1).
  private peek(map: Record<string, Bucket>, id: string, now: number): Bucket {
    const b = Object.hasOwn(map, id) ? map[id] : undefined;
    return b ? { n: b.n, hits: b.hits.filter((t) => now - t < MINUTE_MS) } : { n: 0, hits: [] };
  }

  // Rate check: all limits are tested first; counters move, and entries are created, only if every one passes.
  // Every entry comes from an admitted request and admitted requests are capped per day, so each map holds at
  // most `cap` entries; the explicit check below also holds if restored state is already at that bound.
  async begin(a: { visitor: string; ip: string; test?: boolean; limits: Limits }): Promise<BeginResult> {
    const now = this.clock.now();
    this.roll(now);
    const { limits: l } = a;
    const v = this.peek(this.s.visitors, a.visitor, now);
    const p = this.peek(this.s.ips, a.ip, now);
    if (this.s.global >= l.cap) return { ok: false, reason: 'global' };
    // A test session has a lower daily pool of its own and still counts in the global one, so the total never passes `cap`.
    const testPool = Math.min(l.cap, l.testCap ?? l.cap);
    if (a.test === true && (this.s.testGlobal ?? 0) >= testPool) return { ok: false, reason: 'test-global' };
    if (v.hits.length >= l.perMin) return { ok: false, reason: 'visitor-min' };
    if (v.n >= l.perDay) return { ok: false, reason: 'visitor-day' };
    if (p.hits.length >= l.perMin * l.ipMult || p.n >= l.perDay * l.ipMult) return { ok: false, reason: 'ip' };
    const full = (map: Record<string, Bucket>, id: string) => !Object.hasOwn(map, id) && Object.keys(map).length >= l.cap;
    if (full(this.s.visitors, a.visitor) || full(this.s.ips, a.ip)) return { ok: false, reason: 'global' };
    v.hits.push(now); v.n += 1;
    p.hits.push(now); p.n += 1;
    this.s.visitors[a.visitor] = v;
    this.s.ips[a.ip] = p;
    this.s.global += 1;
    if (a.test === true) this.s.testGlobal = (this.s.testGlobal ?? 0) + 1;
    this.dirty = true;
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
        this.dirty = true;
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
    const b = this.breaker(provider);
    const claimedBefore = b.probeAt;
    const allowed = breakerAllow(b, this.clock.now(), l.breakerMs, true);
    if (b.probeAt !== claimedBefore) this.dirty = true;
    return allowed ? 'ok' : 'open';
  }

  async report(a: { provider: ProviderId; ok: boolean; limits: Limits }): Promise<void> {
    const b = this.breaker(a.provider);
    const before = `${b.fails}|${b.openedAt}|${b.probeAt}`;
    if (a.ok) breakerSuccess(b);
    else breakerFailure(b, this.clock.now(), a.limits.breakerFails);
    if (before !== `${b.fails}|${b.openedAt}|${b.probeAt}`) this.dirty = true;
  }

  // A request that held the half-open probe ended without a verdict (the client left before the first
  // byte): hand the probe back so one visitor cannot keep a healthy provider's breaker shut (review 13, #10).
  // ponytail: clears whichever probe is live; a request that passed `slot` while closed and aborts late could
  // free another request's probe, which only lets a second probe through.
  async release(a: { provider: ProviderId }): Promise<void> {
    const b = this.breaker(a.provider);
    if (b.openedAt !== null && b.probeAt !== null) {
      b.probeAt = null;
      this.dirty = true;
    }
  }

  // A pure read: no day roll, no write. A stale day simply reads as zero used.
  async health(a: { limits: Limits }): Promise<LimiterHealth> {
    const now = this.clock.now();
    const breaker: Record<string, BreakerView> = {};
    for (const [p, b] of Object.entries(this.s.breakers)) breaker[p] = breakerView(b, now, a.limits.breakerMs);
    return { breaker, capUsed: Math.floor(now / DAY_MS) === this.s.day ? this.s.global : 0 };
  }
}
