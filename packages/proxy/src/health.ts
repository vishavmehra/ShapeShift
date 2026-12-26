// GET /llm/health: docs/env.template.md §10B. Configuration health only: no keys, no key
// prefixes, no account ids, no per-visitor counts. A provider is "ok" when it is configured;
// we never spend quota probing it. D-65: in production the endpoint is public, so the body is
// {"ok":bool} and nothing else; the detail (env, providers, breaker, cap) is local only (S4: a preview URL is public too).
// "providers" in the detail means configured; whether one can be used right now is in "breaker" and in ok (D-96).
// ok is also false once the global daily cap is spent (T-713): the one signal a monitor can poll for "judges would get a 429".
import type { Config } from './config-parse';
import { json } from './respond';
import { REAL_IDS } from './providers';
import type { BreakerView, LimiterHealth, LimiterPort, ProviderId, ProviderTable } from './types';

export interface HealthResult {
  status: number;
  body: unknown;
}

export async function computeHealth(cfg: Config, providers: ProviderTable, limiter: LimiterPort): Promise<HealthResult> {
  const ids: readonly ProviderId[] = cfg.mock ? ['mock'] : REAL_IDS;
  const status: Record<string, 'ok' | 'unconfigured'> = {};
  for (const id of ids) status[id] = providers[id] ? 'ok' : 'unconfigured';

  let lim: LimiterHealth | null = null;
  try {
    lim = await limiter.health();
  } catch {
    lim = null;
  }
  const breaker: Record<string, BreakerView> = {};
  for (const id of ids) if (providers[id]) breaker[id] = lim?.breaker[id] ?? 'closed';

  // D-96: ok means a question can be answered. Every alias needs one usable provider in its chain: configured (a key) and
  // with a breaker that is not open. A half-open breaker lets one probe through, so it counts as usable.
  const usable = (p: ProviderId) => providers[p] !== undefined && breaker[p] !== 'open';
  const served = [...cfg.aliases.values()].every(
    (e) => cfg.mock || usable(e.provider) || (e.fallbacks ?? []).some((f) => usable(f.provider)),
  );
  // T-713: a spent global daily cap answers every question with 429, so "a question can be answered" is false. This is also the
  // alert: a free uptime monitor on /llm/health goes red when the cap is hit (the request log carries reason "global" too).
  // The mock keeps its shortcut: local runs are not metered against a pool.
  const capLeft = lim !== null && (cfg.mock || lim.capUsed < cfg.limits.cap);
  const ok = lim !== null && served && capLeft;
  const capRemainingPct = lim ? Math.max(0, Math.round((100 * (cfg.limits.cap - lim.capUsed)) / cfg.limits.cap)) : null;
  const body = cfg.env !== 'local' ? { ok } : { ok, env: cfg.env, providers: status, breaker, capRemainingPct };
  return { status: ok ? 200 : 503, body };
}

export async function handleHealth(cfg: Config, providers: ProviderTable, limiter: LimiterPort): Promise<Response> {
  const h = await computeHealth(cfg, providers, limiter);
  return json(h.status, h.body);
}
