// Glue between Pages Functions and the pure handlers: builds dependencies from env, nothing else.
// The files under functions/ are one-line re-exports of these.
import type { PagesContext } from './cf-types';
import { parseConfig } from './config-parse';
import { COPY } from './copy';
import type { Env } from './env';
import { handleChat, handlePreflight } from './handler';
import type { Deps } from './handler';
import { handleHealth } from './health';
import { LimiterCore, realClock } from './limiter-core';
import { doLimiter, memoryLimiter } from './limiter-do';
import { makeLog } from './log';
import { buildProviders } from './providers';
import { plain } from './respond';
import { withSession } from './session';

type Built = { ok: true; deps: Deps } | { ok: false; res: Response };

// Local dev has no Durable Object: one in-memory limiter per isolate stands in for it.
let localCore: LimiterCore | null = null;

function build(env: Env, waitUntil?: (p: Promise<unknown>) => void): Built {
  const log = makeLog();
  const failed = (names: string[], detail: boolean): Built => {
    log({ event: 'config', ts: Date.now(), status: 503, latencyMs: 0 });
    // Variable NAMES in the body only outside production (env.template.md §10A); never values.
    return { ok: false, res: plain(503, detail && names.length ? COPY.configPrefix + names.join(', ') : COPY.unavailable) };
  };
  const parsed = parseConfig(env);
  if (!parsed.ok) return failed(parsed.missing, parsed.env !== null && parsed.env !== 'production');
  const { cfg } = parsed;
  const limiter = env.LIMITER
    ? doLimiter(env.LIMITER, cfg.limits)
    : cfg.env === 'local'
      ? memoryLimiter((localCore ??= new LimiterCore(realClock)), cfg.limits)
      : null;
  if (!limiter) return failed(['LIMITER'], cfg.env !== 'production');
  const deps: Deps = { cfg, limiter, providers: buildProviders(cfg), log, now: () => Date.now() };
  if (waitUntil) deps.waitUntil = waitUntil;
  return { ok: true, deps };
}

export async function chatEntry(ctx: PagesContext<Env>): Promise<Response> {
  const b = build(ctx.env, (p) => ctx.waitUntil(p));
  return b.ok ? handleChat(ctx.request, b.deps) : b.res;
}

export async function preflightEntry(ctx: PagesContext<Env>): Promise<Response> {
  const b = build(ctx.env);
  return b.ok ? handlePreflight(ctx.request, b.deps.cfg) : b.res;
}

export async function healthEntry(ctx: PagesContext<Env>): Promise<Response> {
  const b = build(ctx.env);
  return b.ok ? handleHealth(b.deps.cfg, b.deps.providers, b.deps.limiter) : b.res;
}

// Pages middleware: sets ss_sid on page responses. A broken proxy config must never break pages.
export async function sessionEntry(ctx: PagesContext<Env>): Promise<Response> {
  const res = await ctx.next();
  const parsed = parseConfig(ctx.env);
  return parsed.ok && res.ok ? withSession(ctx.request, res, parsed.cfg, Date.now()) : res;
}
