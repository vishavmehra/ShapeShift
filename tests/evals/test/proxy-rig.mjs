// The real model proxy, in this process, in mock mode: the same handlers the Pages Functions call (handleBootstrap,
// handleChat, computeHealth), the in-memory limiter and the mock provider, behind a `fetch` the eval client can use.
// The per-visitor limits are raised and the clock is fake, so a full mock run takes seconds and spends nothing.
// This is the proxy's own test setup (packages/proxy/test/helpers.ts); nothing here reaches the network.
import { handleBootstrap } from '../../../packages/proxy/src/bootstrap.ts';
import { parseConfig } from '../../../packages/proxy/src/config-parse.ts';
import { computeHealth } from '../../../packages/proxy/src/health.ts';
import { handleChat } from '../../../packages/proxy/src/handler.ts';
import { LimiterCore } from '../../../packages/proxy/src/limiter-core.ts';
import { memoryLimiter } from '../../../packages/proxy/src/limiter-do.ts';
import { mockProvider } from '../../../packages/proxy/src/providers/mock.ts';
import { envWithout, FakeClock, IP, ORIGIN } from '../../../packages/proxy/test/helpers.ts';
import { createClient } from '../lib/proxy-client.mjs';

const HUGE = 1_000_000;

// The chain a real proxy serves after NEW-18: Nebius first, the paid Anthropic fallback last. Its own map, so the rig does not depend on
// the proxy test helpers' sample map.
const REAL_ALIAS_MAP = JSON.stringify({
  'ss-concierge': {
    provider: 'nebius', model: 'Qwen/Qwen3-30B-A3B-Instruct-2507', max_tokens: 600, temperature: 0.3,
    fallback: { provider: 'anthropic', model: 'claude-sonnet-5-5' },
  },
});

export const PROXY_ORIGIN = ORIGIN;

/** @param {{ mock?: boolean }} [options] mock false builds a proxy that looks like it has real providers */
export function createProxyRig({ mock = true } = {}) {
  const env = mock
    ? envWithout({ SS_MOCK_PROVIDER: 'true' }, 'SS_ALIAS_MAP', 'NEBIUS_API_KEY', 'ANTHROPIC_API_KEY', 'CF_AI_TOKEN', 'CF_ACCOUNT_ID')
    : { ...envWithout({}, 'SS_MOCK_PROVIDER'), SS_ALIAS_MAP: REAL_ALIAS_MAP };
  const parsed = parseConfig(env);
  if (!parsed.ok) throw new Error(`rig: bad env ${parsed.missing.join(',')}`);
  const cfg = { ...parsed.cfg, limits: { ...parsed.cfg.limits, perMin: HUGE, perDay: HUGE, cap: HUGE, rpm: HUGE } };
  const clock = new FakeClock();
  const limiter = memoryLimiter(new LimiterCore(clock), cfg.limits);
  const providers = mock ? { mock: mockProvider } : { nebius: mockProvider };
  const deps = { cfg, limiter, providers, log: () => {}, now: clock.now };

  const fetchImpl = async (url, init = {}) => {
    const { pathname } = new URL(url);
    const headers = new Headers(init.headers ?? {});
    headers.set('CF-Connecting-IP', IP);
    const request = new Request(url, { ...init, headers });
    if (pathname === '/llm/v1/session') return handleBootstrap(request, cfg, clock.now());
    if (pathname === '/llm/v1/chat/completions') return handleChat(request, deps);
    if (pathname === '/llm/health') {
      const h = await computeHealth(cfg, providers, limiter);
      return new Response(JSON.stringify(h.body), { status: h.status, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response('not found', { status: 404 });
  };
  const client = () => createClient({ base: ORIGIN, fetchImpl, retryWaitMs: 1, sleep: async () => {} });
  return { cfg, fetchImpl, client };
}
