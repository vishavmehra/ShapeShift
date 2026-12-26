// CT-19 / CT-35 (config-and-thresholds.md §11A): the global cap default follows SS_ENV, a variable still wins.
// T-722 / T-729 (models.md §3.1, security.md AC-02): the Concierge output cap, and the one place it can be tightened.
// T-713 (competition-rules.md §12D1): a spent daily cap is visible in /llm/health, and raising the cap is safe.
import { describe, expect, it } from 'vitest';
import { parseConfig } from '../src/config-parse';
import { BUDGETS, CAP_CEILING, ENV_NAMES, ENV_VALUES, RANGES } from '../src/config';
import type { EnvName } from '../src/config';
import type { Env } from '../src/env';
import { handleHealth } from '../src/health';
import { memoryLimiter } from '../src/limiter-do';
import { SALT, fake, okProvider, rig, testEnv } from './helpers';

// What a deployed environment needs to pass parseConfig (https origin, real-looking secrets); local needs nothing extra.
const forEnv = (name: EnvName, o: Env = {}): Env =>
  testEnv({ SS_ENV: name, SS_SITE_ORIGINS: 'https://a.test', SS_IP_SALT: `${SALT}-different`, ...o });
const parsed = (e: Env) => {
  const r = parseConfig(e);
  if (!r.ok) throw new Error(`expected ok, missing: ${r.missing.join(',')}`);
  return r.cfg;
};
const ALIAS = JSON.stringify({ 'ss-concierge': { provider: 'nebius', model: 'g', max_tokens: 600, temperature: 0.3 } });
const names = (e: Env): string[] => {
  const r = parseConfig(e);
  return r.ok ? [] : r.missing;
};

describe('CT-19: the global cap default follows SS_ENV (100 local, 200 preview, 800 production)', () => {
  it('the table is the documented one', () => {
    expect(ENV_NAMES).toEqual(['local', 'preview', 'production']);
    expect(ENV_VALUES).toEqual({ local: { globalDailyCap: 100 }, preview: { globalDailyCap: 200 }, production: { globalDailyCap: 800 } });
  });

  it.each(ENV_NAMES)('%s gets its own default with no variable set', (name) => {
    expect(parsed(forEnv(name)).limits.cap).toBe(ENV_VALUES[name].globalDailyCap);
  });

  it('a variable wins over the table, in every environment', () => {
    for (const name of ENV_NAMES) expect(parsed(forEnv(name, { SS_GLOBAL_DAILY_CAP: '37' })).limits.cap, name).toBe(37);
  });

  it('negative: an empty variable is "unset"; zero, a sign, a fraction or text is a configuration error', () => {
    expect(parsed(forEnv('production', { SS_GLOBAL_DAILY_CAP: '' })).limits.cap).toBe(800);
    for (const bad of ['0', '-5', '1.5', '8e2', 'lots', ' 800']) expect(names(forEnv('production', { SS_GLOBAL_DAILY_CAP: bad })), bad).toContain('SS_GLOBAL_DAILY_CAP');
  });

  it('negative: the production default is not the local one (a local-sized cap would fail Stage 1 under load)', () => {
    expect(parsed(forEnv('production')).limits.cap).not.toBe(parsed(forEnv('local')).limits.cap);
  });
});

describe('T-713: raising the cap for the judges can never become a configuration failure', () => {
  it('a value above the ceiling is clamped to it, not refused (the limiter keeps its state in one stored value)', () => {
    expect(parsed(forEnv('production', { SS_GLOBAL_DAILY_CAP: String(CAP_CEILING) })).limits.cap).toBe(CAP_CEILING);
    expect(parsed(forEnv('production', { SS_GLOBAL_DAILY_CAP: String(CAP_CEILING + 1) })).limits.cap).toBe(CAP_CEILING);
    expect(parsed(forEnv('production', { SS_GLOBAL_DAILY_CAP: '99999999' })).limits.cap).toBe(CAP_CEILING);
  });

  it('the ceiling is well above the production default, so a raise is always possible', () => {
    expect(CAP_CEILING).toBeGreaterThan(ENV_VALUES.production.globalDailyCap * 4);
  });
});

describe('/llm/health and the cap (T-713): the alert a monitor can poll', () => {
  const health = async (r: ReturnType<typeof rig>) => {
    const res = await handleHealth(r.deps.cfg, r.deps.providers, r.deps.limiter);
    return { status: res.status, body: JSON.parse(await res.text()) as Record<string, unknown> };
  };
  const spend = async (r: ReturnType<typeof rig>, n: number) => {
    for (let i = 0; i < n; i++) {
      const hex = i.toString(16).padStart(16, '0');
      await r.core.begin({ visitor: hex, ip: hex, limits: r.deps.cfg.limits });
    }
  };
  const prod = (cap: string) => rig({ nebius: okProvider().call }, { SS_ENV: 'production', SS_SITE_ORIGINS: 'https://a.test', SS_IP_SALT: `${SALT}-different`, SS_GLOBAL_DAILY_CAP: cap, SS_ALIAS_MAP: ALIAS });

  it('positive: below the cap production is 200 {"ok":true} and nothing else', async () => {
    const r = prod('5');
    await spend(r, 4);
    expect(await health(r)).toEqual({ status: 200, body: { ok: true } });
  });

  it('negative: once the cap is spent it is 503 {"ok":false}, still with no detail', async () => {
    const r = prod('5');
    await spend(r, 5);
    expect(await health(r)).toEqual({ status: 503, body: { ok: false } });
  });

  it('raising the cap makes the SAME spent state healthy again: no reset is needed (the cap is handed in on every call)', async () => {
    const r = prod('5');
    await spend(r, 5);
    expect((await health(r)).status).toBe(503);
    const raised = parsed(forEnv('production', { SS_GLOBAL_DAILY_CAP: '50', SS_ALIAS_MAP: ALIAS }));
    const res = await handleHealth(raised, r.deps.providers, memoryLimiter(r.core, raised.limits));
    expect(res.status).toBe(200);
    expect(await r.core.begin({ visitor: 'f'.repeat(16), ip: 'e'.repeat(16), limits: raised.limits })).toEqual({ ok: true });
  });

  it('the mock keeps its shortcut: a local mock run is never "down" because it was used a lot', async () => {
    const r = rig({}, { SS_MOCK_PROVIDER: 'true', SS_GLOBAL_DAILY_CAP: '2' });
    r.deps.providers = { mock: fake(() => new Response()).call };
    await spend(r, 2);
    expect((await health(r)).status).toBe(200);
  });
});

describe('T-722 / T-729: the Concierge output cap', () => {
  const alias = (max: number) => JSON.stringify({ 'ss-concierge': { provider: 'nebius', model: 'g', max_tokens: max, temperature: 0.3 } });
  const cap = (e: Env) => parsed(e).aliases.get('ss-concierge')?.maxTokens;

  it('the documented budget: 600 output tokens, a typical prompt of 1,500 to 3,000', () => {
    expect(BUDGETS.conciergeOutputTokens).toBe(600);
    expect(BUDGETS.conciergePromptTokens).toEqual([1_500, 3_000]);
    expect(RANGES.conciergeMaxTokens).toEqual([400, 800]);
  });

  it('unset: the alias map value is used (600 in every shipped map); mock mode serves 600 too', () => {
    expect(cap(forEnv('production', { SS_ALIAS_MAP: alias(600) }))).toBe(600);
    expect(cap(testEnv({ SS_MOCK_PROVIDER: 'true', SS_ALIAS_MAP: '' }))).toBe(BUDGETS.conciergeOutputTokens);
  });

  it('SS_MAX_TOKENS_CONCIERGE replaces the alias value, inside 400 to 800', () => {
    for (const n of [400, 600, 800]) expect(cap(forEnv('production', { SS_ALIAS_MAP: alias(1_000), SS_MAX_TOKENS_CONCIERGE: String(n) })), String(n)).toBe(n);
  });

  it('negative: outside 400 to 800, or not a whole number, is a configuration error outside local', () => {
    for (const bad of ['399', '801', '2048', '0', '-1', '600.5', 'many']) {
      expect(names(forEnv('production', { SS_ALIAS_MAP: alias(600), SS_MAX_TOKENS_CONCIERGE: bad })), bad).toContain('SS_MAX_TOKENS_CONCIERGE');
    }
  });

  it('local relaxes the floor to 1 like every other range, so a test can use a tiny cap', () => {
    expect(cap(testEnv({ SS_ALIAS_MAP: alias(600), SS_MAX_TOKENS_CONCIERGE: '50' }))).toBe(50);
  });

  it('only ss-concierge is changed: the override never reaches a request for another alias (400 anyway, D-43)', () => {
    const both = JSON.stringify({
      'ss-concierge': { provider: 'nebius', model: 'g', max_tokens: 600, temperature: 0.3 },
      'ss-writer': { provider: 'nebius', model: 'w', max_tokens: 800, temperature: 0.2 },
    });
    const cfg = parsed(forEnv('production', { SS_ALIAS_MAP: both, SS_MAX_TOKENS_CONCIERGE: '500' }));
    expect([...cfg.aliases.keys()]).toEqual(['ss-concierge']);
    expect(cfg.aliases.get('ss-concierge')?.maxTokens).toBe(500);
  });
});
