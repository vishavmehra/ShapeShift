// Durable Object shell around LimiterCore, plus the client the Pages Function uses to reach it.
// One object (idFromName('global')) holds all counters: docs/technical-doc.md §12, decision D-10
// (Durable Object, never Workers KV).
//
// VERIFY IN CLOUDFLARE: the class is exported from a separate Worker (limiter-worker.ts, script
// "ss-limiter") and bound into the Pages project; binding syntax per docs/dependencies.md §12C.2.
// VERIFY IN CLOUDFLARE: constructor(state, env) and fetch(request) are the DO entry points, and
// state.storage.put of one JSON value is allowed on a SQLite-backed object.
import type { DurableObjectNamespaceLike, DurableObjectStateLike } from './cf-types';
import { PROVIDER_IDS } from './config';
import { LimiterCore, realClock } from './limiter-core';
import type { Clock, LimiterState } from './limiter-core';
import type { Limits, LimiterPort, ProviderId } from './types';

const KEY = 'state';
const HEX_ID = /^[0-9a-f]{16}$/; // ids reach us pre-hashed; refuse anything else
const bad = () => new Response(null, { status: 400 });
// Providers are a closed set, so the per-provider maps in the state stay bounded.
const provider = (v: unknown): ProviderId | null => PROVIDER_IDS.find((p) => p === v) ?? null;

export class Limiter {
  private core: LimiterCore;
  private ready: Promise<void>;

  constructor(private state: DurableObjectStateLike, private clock: Clock = realClock) {
    this.core = new LimiterCore(clock);
    this.ready = this.state.blockConcurrencyWhile(async () => {
      const saved = await this.state.storage.get<LimiterState>(KEY);
      this.core = new LimiterCore(this.clock, saved);
    });
  }

  async fetch(request: Request): Promise<Response> {
    await this.ready;
    const url = new URL(request.url);
    const a = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (request.method !== 'POST' || !a) return bad();
    const limits = a['limits'] as Limits;
    const p = provider(a['provider']);
    let out: unknown;
    if (url.pathname === '/begin') {
      if (!HEX_ID.test(String(a['visitor'])) || !HEX_ID.test(String(a['ip']))) return bad();
      out = await this.core.begin({ visitor: String(a['visitor']), ip: String(a['ip']), limits });
    } else if (url.pathname === '/slot') {
      if (!p) return bad();
      out = await this.core.slot({ provider: p, queueMs: Number(a['queueMs']), limits });
    } else if (url.pathname === '/report') {
      if (!p) return bad();
      await this.core.report({ provider: p, ok: a['ok'] === true, limits });
      out = {};
    } else if (url.pathname === '/release') {
      if (!p) return bad();
      await this.core.release({ provider: p });
      out = {};
    } else if (url.pathname === '/health') {
      out = await this.core.health({ limits });
    } else {
      return new Response(null, { status: 404 });
    }
    // Write only when something changed: health, refusals and no-op reports cost no storage write (review 13, #8).
    if (this.core.takeDirty()) await this.state.storage.put(KEY, this.core.snapshot());
    return Response.json(out);
  }
}

// Pages Function side: same LimiterPort as the in-memory limiter, over stub.fetch.
export function doLimiter(ns: DurableObjectNamespaceLike, limits: Limits): LimiterPort {
  const call = async <T>(path: string, body: Record<string, unknown>): Promise<T> => {
    const stub = ns.get(ns.idFromName('global'));
    const res = await stub.fetch(`https://limiter${path}`, { method: 'POST', body: JSON.stringify({ ...body, limits }) });
    if (!res.ok) throw new Error(`limiter ${path} ${res.status}`);
    return (await res.json()) as T;
  };
  return {
    begin: (a) => call('/begin', a),
    slot: (provider, queueMs) => call('/slot', { provider, queueMs }),
    report: async (provider, ok) => void (await call('/report', { provider, ok })),
    release: async (provider) => void (await call('/release', { provider })),
    health: () => call('/health', {}),
  };
}

// Local dev and tests: no Durable Object, same logic in process memory.
export function memoryLimiter(core: LimiterCore, limits: Limits): LimiterPort {
  return {
    begin: (a) => core.begin({ ...a, limits }),
    slot: (provider, queueMs) => core.slot({ provider, queueMs, limits }),
    report: (provider, ok) => core.report({ provider, ok, limits }),
    release: (provider) => core.release({ provider }),
    health: () => core.health({ limits }),
  };
}
