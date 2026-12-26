// X1 + X3 (security report 2026-12-21b): /llm/v1 trusts nothing the browser adds. On loopback the runtime mirrors the whole BYOK
// profile, key included, into the nsweb_byok_profiles_v1 cookie, and may send an Authorization header. The proxy must not read,
// forward, log, store or echo either; providers get only the publisher key from the proxy's own secrets.
import { describe, expect, it, vi } from 'vitest';
import { handleChat } from '../src/handler';
import { makeLog } from '../src/log';
import { buildProviders } from '../src/providers';
import { chatRequest, cookie, okProvider, rig, testConfig } from './helpers';

const CLIENT_TOKEN = 'CLIENT-TOKEN-X1-sk-should-never-travel';
const PROFILE_KEY = 'sk-PROFILE-KEY-X1-should-never-travel';
const PROFILE_COOKIE = `nsweb_byok_profiles_v1=${encodeURIComponent(JSON.stringify({ active: 'p1', profiles: { p1: { key: PROFILE_KEY } } }))}`;
const LEAKS = [CLIENT_TOKEN, PROFILE_KEY, 'nsweb_byok'];
const NEBIUS = 'nebius-publisher-key-X1';
const NVIDIA = 'nvidia-publisher-key-X1';
const ANTHROPIC = 'anthropic-publisher-key-X1';
const MAP = JSON.stringify({
  'ss-concierge': {
    provider: 'nebius', model: 'g-1', max_tokens: 600, temperature: 0.3,
    fallback: [{ provider: 'nvidia', model: 'n-1' }, { provider: 'anthropic', model: 'a-1' }],
  },
});
const ENV = { SS_ALIAS_MAP: MAP, NEBIUS_API_KEY: NEBIUS, NVIDIA_API_KEY: NVIDIA, ANTHROPIC_API_KEY: ANTHROPIC };

// Everything a hostile or merely over-helpful browser can attach to the request.
async function withClientCredentials(clock: Parameters<typeof chatRequest>[0]) {
  const sid = await cookie(clock.t);
  const req = await chatRequest(clock, undefined, {
    cookie: `${sid}; ${PROFILE_COOKIE}`,
    headers: { Authorization: `Bearer ${CLIENT_TOKEN}`, 'X-Api-Key': CLIENT_TOKEN, 'x-goog-api-key': CLIENT_TOKEN },
  });
  return { req, sid: sid.replace('ss_sid=', '') };
}

describe('X1: a client Authorization header and the BYOK profile cookie are ignored', () => {
  it('every provider in the chain gets only its publisher key, and no client header or cookie', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchFn = (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return Promise.resolve(new Response(null, { status: 500 })); // fail each provider so the whole chain is used
    };
    const r = rig(buildProviders(testConfig(ENV), fetchFn), ENV);
    const { req } = await withClientCredentials(r.clock);
    const res = await handleChat(req, r.deps);
    expect(res.status).toBe(503);
    expect(calls).toHaveLength(3);
    const auth = calls.map((c) => c.init.headers as Record<string, string>);
    expect(auth[0]?.['Authorization']).toBe(`Bearer ${NEBIUS}`);
    expect(auth[1]?.['Authorization']).toBe(`Bearer ${NVIDIA}`);
    expect(auth[2]?.['x-api-key']).toBe(ANTHROPIC);
    expect(auth[2]?.['Authorization']).toBeUndefined();
    for (const c of calls) {
      const all = JSON.stringify({ url: c.url, init: c.init });
      for (const leak of LEAKS) expect(all, leak).not.toContain(leak);
      expect(Object.keys(c.init.headers as object).map((k) => k.toLowerCase())).not.toContain('cookie');
      expect(c.init.redirect).toBe('manual'); // X3: a 3xx must never replay a key elsewhere
    }
  });

  it('logs, limiter state, response body and response headers never hold the client token or the cookie', async () => {
    const lines: string[] = [];
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation((...a: unknown[]) => void lines.push(`${m}:${a.join(' ')}`)));
    let text = '';
    let headers = '';
    let sid = '';
    const r = rig({ nebius: okProvider('fine').call }, ENV);
    try {
      r.deps.log = makeLog();
      const built = await withClientCredentials(r.clock);
      sid = built.sid;
      const res = await handleChat(built.req, r.deps);
      expect(res.status).toBe(200);
      text = await res.text();
      headers = JSON.stringify([...res.headers]);
    } finally {
      spies.forEach((s) => s.mockRestore());
    }
    expect(lines).toHaveLength(1);
    const state = JSON.stringify(r.core.snapshot());
    for (const leak of [...LEAKS, sid]) {
      expect(lines.join('\n'), `log: ${leak}`).not.toContain(leak);
      expect(state, `limiter: ${leak}`).not.toContain(leak);
      expect(text, `body: ${leak}`).not.toContain(leak);
      expect(headers, `headers: ${leak}`).not.toContain(leak);
    }
  });

  it('a request with a BYOK cookie but no ss_sid is still refused: the cookie is no credential', async () => {
    const r = rig({ nebius: okProvider().call }, ENV);
    const res = await handleChat(
      await chatRequest(r.clock, undefined, { cookie: PROFILE_COOKIE, headers: { Authorization: `Bearer ${CLIENT_TOKEN}` } }), r.deps);
    expect(res.status).toBe(401);
    expect(await res.text()).not.toContain(PROFILE_KEY);
  });
});
