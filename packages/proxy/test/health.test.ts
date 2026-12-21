import { describe, expect, it } from 'vitest';
import { handleHealth } from '../src/health';
import { buildProviders } from '../src/providers';
import { KEY, okProvider, rig, testConfig } from './helpers';

const get = async (r: ReturnType<typeof rig>) => {
  const res = await handleHealth(r.deps.cfg, r.deps.providers, r.deps.limiter);
  return { status: res.status, text: await res.text(), headers: res.headers };
};

describe('GET /llm/health (env.template.md §10B)', () => {
  it('reports env, per-provider config, breaker and cap, in the documented shape', async () => {
    const r = rig({ gemini: okProvider().call, 'workers-ai': okProvider().call });
    const out = await get(r);
    expect(out.status).toBe(200);
    expect(out.headers.get('Cache-Control')).toBe('no-store');
    expect(JSON.parse(out.text)).toEqual({
      ok: true,
      env: 'local',
      providers: { gemini: 'ok', 'workers-ai': 'ok', nebius: 'unconfigured', nvidia: 'unconfigured', anthropic: 'unconfigured' },
      breaker: { gemini: 'closed', 'workers-ai': 'closed' },
      capRemainingPct: 100,
    });
  });

  it('never includes keys, key prefixes or account ids', async () => {
    const cfg = testConfig();
    const r = rig(buildProviders(cfg));
    const { text } = await get(r);
    for (const secret of [KEY, KEY.slice(0, 6), 'cf-token', 'acct']) expect(text).not.toContain(secret);
  });

  it('shows an open breaker and the remaining cap as a percentage only', async () => {
    const r = rig({ gemini: okProvider().call, 'workers-ai': okProvider().call }, { SS_GLOBAL_DAILY_CAP: '10' });
    const limits = r.deps.cfg.limits;
    await r.core.begin({ visitor: 'a'.repeat(16), ip: 'b'.repeat(16), limits });
    await r.core.begin({ visitor: 'c'.repeat(16), ip: 'd'.repeat(16), limits });
    for (let i = 0; i < 3; i++) await r.core.report({ provider: 'gemini', ok: false, limits });
    const body = JSON.parse((await get(r)).text) as { breaker: Record<string, string>; capRemainingPct: number };
    expect(body.breaker['gemini']).toBe('open');
    expect(body.breaker['workers-ai']).toBe('closed');
    expect(body.capRemainingPct).toBe(80);
  });

  it('mock mode lists the mock provider only', async () => {
    const cfg = testConfig({ SS_MOCK_PROVIDER: 'true' });
    const r = rig(buildProviders(cfg));
    r.deps.cfg = cfg;
    expect(JSON.parse((await get(r)).text)).toMatchObject({ ok: true, providers: { mock: 'ok' }, breaker: { mock: 'closed' } });
  });

  it('503 and ok:false when an alias has no configured provider or the limiter is unreachable', async () => {
    const noKeys = await get(rig({}));
    expect(noKeys.status).toBe(503);
    expect(JSON.parse(noKeys.text)).toMatchObject({ ok: false });
    const r = rig({ gemini: okProvider().call });
    r.deps.limiter = { ...r.deps.limiter, health: () => Promise.reject(new Error('down')) };
    const down = JSON.parse((await get(r)).text) as { ok: boolean; capRemainingPct: number | null };
    expect(down).toMatchObject({ ok: false, capRemainingPct: null });
  });
});

// D-65 + S4: outside local the endpoint is public (a preview URL is as public as production) and tells a stranger nothing but up or down.
describe('GET /llm/health in production and preview (D-65, S4)', () => {
  const prod = (providers: Parameters<typeof rig>[0]) => rig(providers, { SS_ENV: 'production' });

  it('returns exactly {"ok":true} and no detail', async () => {
    const out = await get(prod({ gemini: okProvider().call, 'workers-ai': okProvider().call }));
    expect(out.status).toBe(200);
    expect(out.headers.get('Cache-Control')).toBe('no-store');
    expect(JSON.parse(out.text)).toEqual({ ok: true });
  });

  it('returns exactly {"ok":false} with 503 when unhealthy, still no detail', async () => {
    const noKeys = await get(prod({}));
    expect(noKeys.status).toBe(503);
    expect(JSON.parse(noKeys.text)).toEqual({ ok: false });
    const r = prod({ gemini: okProvider().call });
    r.deps.limiter = { ...r.deps.limiter, health: () => Promise.reject(new Error('down')) };
    expect(JSON.parse((await get(r)).text)).toEqual({ ok: false });
  });

  it('preview is trimmed like production: exactly {"ok":bool}, no env, providers, breaker or cap', async () => {
    const pv = (providers: Parameters<typeof rig>[0]) => rig(providers, { SS_ENV: 'preview' });
    const up = await get(pv({ gemini: okProvider().call, 'workers-ai': okProvider().call }));
    expect(up.status).toBe(200);
    expect(JSON.parse(up.text)).toEqual({ ok: true });
    const down = await get(pv({}));
    expect(down.status).toBe(503);
    expect(JSON.parse(down.text)).toEqual({ ok: false });
    for (const word of ['env', 'providers', 'breaker', 'capRemainingPct', 'gemini', 'preview']) expect(up.text + down.text).not.toContain(word);
  });

  it('local still shows the full detail for the maintainer', async () => {
    const body = JSON.parse((await get(rig({ gemini: okProvider().call, 'workers-ai': okProvider().call }, { SS_ENV: 'local' }))).text);
    expect(body).toMatchObject({ ok: true, env: 'local', providers: { gemini: 'ok' }, breaker: { gemini: 'closed' }, capRemainingPct: 100 });
  });
});

// D-96: ok means a visitor's question can be answered, so a provider with an open breaker does not count.
describe('GET /llm/health: usable providers only (D-96)', () => {
  const trip = async (r: ReturnType<typeof rig>, provider: 'gemini' | 'workers-ai') => {
    for (let i = 0; i < r.deps.cfg.limits.breakerFails; i++) await r.core.report({ provider, ok: false, limits: r.deps.cfg.limits });
  };
  const prod = (providers: Parameters<typeof rig>[0]) => rig(providers, { SS_ENV: 'production' });
  const body = async (r: ReturnType<typeof rig>) => {
    const out = await get(r);
    return { status: out.status, json: JSON.parse(out.text) as unknown };
  };

  it('production: the only provider with an open breaker gives 503 and exactly {"ok":false}', async () => {
    const r = prod({ gemini: okProvider().call }); // the alias fallback has no key
    expect(await body(r)).toEqual({ status: 200, json: { ok: true } });
    await trip(r, 'gemini');
    expect(await body(r)).toEqual({ status: 503, json: { ok: false } });
  });

  it('production: an open primary with a usable fallback is still ok:true', async () => {
    const r = prod({ gemini: okProvider().call, 'workers-ai': okProvider().call });
    await trip(r, 'gemini');
    expect(await body(r)).toEqual({ status: 200, json: { ok: true } });
  });

  it('production: both providers open is ok:false', async () => {
    const r = prod({ gemini: okProvider().call, 'workers-ai': okProvider().call });
    await trip(r, 'gemini');
    await trip(r, 'workers-ai');
    expect(await body(r)).toEqual({ status: 503, json: { ok: false } });
  });

  it('a breaker whose cool-off ended (half-open, one probe allowed) counts as usable', async () => {
    const r = prod({ gemini: okProvider().call });
    await trip(r, 'gemini');
    r.clock.t += r.deps.cfg.limits.breakerMs + 1;
    expect(await body(r)).toEqual({ status: 200, json: { ok: true } });
  });

  it('local shows the breaker next to ok', async () => {
    const r = rig({ gemini: okProvider().call });
    await trip(r, 'gemini');
    expect(await body(r)).toMatchObject({ status: 503, json: { ok: false, env: 'local', breaker: { gemini: 'open' } } });
  });
});

