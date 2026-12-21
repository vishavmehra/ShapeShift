// Glue between Pages Functions and the pure handlers: builds dependencies from env, nothing else.
// The files under functions/ are one-line re-exports of these.
import type { PagesContext } from './cf-types';
import { PROPOSED } from './config';
import { parseConfig } from './config-parse';
import { COPY } from './copy';
import type { Env } from './env';
import { handleBootstrap } from './bootstrap';
import { handleChat, handlePreflight } from './handler';
import type { Deps } from './handler';
import { computeHealth } from './health';
import type { HealthResult } from './health';
import { LimiterCore, realClock } from './limiter-core';
import { doLimiter, memoryLimiter } from './limiter-do';
import { makeLog } from './log';
import { buildProviders } from './providers';
import { json, plain } from './respond';
import { withSession } from './session';

type Built = { ok: true; deps: Deps } | { ok: false; res: Response };

// Local dev has no Durable Object: one in-memory limiter per isolate stands in for it.
let localCore: LimiterCore | null = null;

// A configuration that cannot serve: counts only in the log, a safe body for the visitor.
// D-126: variable NAMES in the body only in local; a preview URL is as public as production. Never values.
function configFailed(names: string[], detail: boolean): Response {
  makeLog()({ event: 'config', ts: Date.now(), status: 503, latencyMs: 0 });
  return plain(503, detail && names.length ? COPY.configPrefix + names.join(', ') : COPY.unavailable);
}

function build(env: Env, waitUntil?: (p: Promise<unknown>) => void): Built {
  const log = makeLog();
  const failed = (names: string[], detail: boolean): Built => ({ ok: false, res: configFailed(names, detail) });
  const parsed = parseConfig(env);
  if (!parsed.ok) return failed(parsed.missing, parsed.env === 'local');
  const { cfg } = parsed;
  const limiter = env.LIMITER
    ? doLimiter(env.LIMITER, cfg.limits)
    : cfg.env === 'local'
      ? memoryLimiter((localCore ??= new LimiterCore(realClock)), cfg.limits)
      : null;
  if (!limiter) return failed(['LIMITER'], cfg.env === 'local');
  const deps: Deps = { cfg, limiter, providers: buildProviders(cfg), log, now: () => Date.now() };
  if (waitUntil) deps.waitUntil = waitUntil;
  return { ok: true, deps };
}

export async function chatEntry(ctx: PagesContext<Env>): Promise<Response> {
  const b = build(ctx.env, (p) => ctx.waitUntil(p));
  return b.ok ? handleChat(ctx.request, b.deps) : b.res;
}

// D-141: POST /llm/v1/session. Needs the configuration only: no limiter, no providers.
export async function bootstrapEntry(ctx: PagesContext<Env>): Promise<Response> {
  const parsed = parseConfig(ctx.env);
  return parsed.ok ? handleBootstrap(ctx.request, parsed.cfg, Date.now()) : configFailed(parsed.missing, parsed.env === 'local');
}

export async function preflightEntry(ctx: PagesContext<Env>): Promise<Response> {
  const b = build(ctx.env);
  return b.ok ? handlePreflight(ctx.request, b.deps.cfg) : b.res;
}

// /llm/health is public and unauthenticated, so it must not be a way to spend Durable Object requests:
// one limiter read is shared by every health call (and by concurrent ones, the promise is stored) for
// PROPOSED.healthTtlMs per isolate. The key is the DO binding object; if Workers hands out a fresh binding
// object per request the memo simply misses and every call reads once, as before.
// VERIFIED LOCALLY (wrangler 4.176.0, workerd, 2026-12-21): env.LIMITER keeps its identity across requests (a cached health answer
// survived the Durable Object going away for the TTL). Only the deployed edge can show how many isolates serve one site.
const LOCAL_HEALTH_KEY = {};
const healthMemo = new WeakMap<object, { at: number; result: Promise<HealthResult> }>();

export async function healthEntry(ctx: PagesContext<Env>): Promise<Response> {
  const b = build(ctx.env);
  if (!b.ok) return b.res;
  const key = ctx.env.LIMITER ?? LOCAL_HEALTH_KEY;
  const now = Date.now();
  let m = healthMemo.get(key);
  if (!m || now - m.at >= PROPOSED.healthTtlMs) {
    m = { at: now, result: computeHealth(b.deps.cfg, b.deps.providers, b.deps.limiter) };
    healthMemo.set(key, m);
  }
  const h = await m.result;
  return json(h.status, h.body);
}

// Pages middleware: sets ss_sid on page responses. A broken proxy config must never break pages.
export async function sessionEntry(ctx: PagesContext<Env>): Promise<Response> {
  const res = await ctx.next();
  const parsed = parseConfig(ctx.env);
  // 304 too: a page revalidated by the browser must still be able to refresh an expired cookie.
  // VERIFIED LOCALLY (wrangler 4.176.0, workerd, 2026-12-21): next() yields 304 for a conditional asset request and the cookie is added.
  // VERIFY IN BROWSER: browsers apply Set-Cookie from a 304 (an e2e check, not a server one).
  return parsed.ok && (res.ok || res.status === 304) ? withSession(ctx.request, res, parsed.cfg, Date.now()) : res;
}
