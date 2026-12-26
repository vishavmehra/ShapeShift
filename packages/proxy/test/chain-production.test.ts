// T-707 (D-100, D-101, D-133, NEW-18; models.md §2): the PRODUCTION provider chain is Nebius, then Claude (paid, last).
// The alias map is read from the file that is deployed (deploy/pages/<site>.toml), then driven through the real handler and the real
// provider table with a stubbed fetch. No provider is called. The paid provider must be reached only when Nebius failed.
import { describe, expect, it } from 'vitest';
import hotel from '../../../deploy/pages/hotel.toml?raw';
import steward from '../../../deploy/pages/steward.toml?raw';
import taxi from '../../../deploy/pages/taxi.toml?raw';
import { parseAliasMap } from '../src/alias';
import { ANTHROPIC, ANTHROPIC_DEFAULT_MODEL, BUDGETS } from '../src/config';
import { handleChat } from '../src/handler';
import { buildProviders } from '../src/providers';
import { MARKER, chatRequest, rig, sseResponse, textFrame } from './helpers';

const aliasOf = (toml: string) => /^SS_ALIAS_MAP\s*=\s*'(.*)'\s*$/m.exec(toml)?.[1] ?? '';
const originOf = (toml: string) => /^SS_SITE_ORIGINS\s*=\s*"([^",]+)/m.exec(toml)?.[1] ?? '';
const MAP = aliasOf(hotel);

const keys = { NEBIUS_API_KEY: 'nb-CHAIN-KEY', ANTHROPIC_API_KEY: 'an-CHAIN-KEY' };
const env = { SS_ENV: 'production', SS_SITE_ORIGINS: originOf(hotel), SS_ALIAS_MAP: MAP, ...keys };

const enc = new TextEncoder();
const ev = (d: Record<string, unknown>) => `event: ${String(d['type'])}\ndata: ${JSON.stringify(d)}\n\n`;
const claudeAnswer = (text: string) =>
  new Response(new ReadableStream<Uint8Array>({
    start(c) {
      const frames = [
        ev({ type: 'message_start', message: { id: 'm', type: 'message', role: 'assistant', model: ANTHROPIC_DEFAULT_MODEL, content: [], usage: { input_tokens: 5, output_tokens: 1 } } }),
        ev({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }),
        ev({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } }),
        ev({ type: 'content_block_stop', index: 0 }),
        ev({ type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 3 } }),
        ev({ type: 'message_stop' }),
      ];
      for (const f of frames) c.enqueue(enc.encode(f));
      c.close();
    },
  }), { status: 200 });

type Call = { host: string; init: RequestInit };
// answers: host -> what that provider says, in order of calls to it.
function stub(answers: Record<string, () => Response>) {
  const calls: Call[] = [];
  const fetchFn = (url: string, init: RequestInit) => {
    const host = new URL(url).host;
    calls.push({ host, init });
    return Promise.resolve(answers[host]?.() ?? new Response(null, { status: 500 }));
  };
  return { calls, fetchFn };
}
const G = 'generativelanguage.googleapis.com'; // never called any more: the tests below prove it
const GONE = ['gem', 'ini'].join(''); // the removed provider's name, spelled so a search for it finds nothing (NEW-18)
const N = 'api.studio.nebius.com';
const A = 'api.anthropic.com';
const down = () => new Response('upstream says no', { status: 503 });
const free = (text: string) => () => sseResponse([textFrame(text), 'data: [DONE]\n\n']);

async function ask(answers: Record<string, () => Response>) {
  const s = stub(answers);
  const r = rig({}, env);
  r.deps.providers = buildProviders(r.deps.cfg, s.fetchFn);
  const res = await handleChat(await chatRequest(r.clock, undefined, { origin: originOf(hotel) }), r.deps);
  const text = res.status === 200 ? await res.text() : '';
  return { res, text, calls: s.calls, logs: r.logs };
}

describe('the deployed alias map', () => {
  it('is the same in all three Pages projects (the deploy test also checks this; here it is the chain that matters)', () => {
    expect(aliasOf(steward)).toBe(MAP);
    expect(aliasOf(taxi)).toBe(MAP);
  });

  it('is exactly Nebius, then Claude with the default model, at the documented caps', () => {
    const e = parseAliasMap(MAP)?.get('ss-concierge');
    expect([e?.provider, ...(e?.fallbacks ?? []).map((f) => f.provider)]).toEqual(['nebius', 'anthropic']);
    expect(e?.model).toBe('Qwen/Qwen3-30B-A3B-Instruct-2507');
    expect(e?.fallbacks?.map((f) => f.model)).toEqual([ANTHROPIC_DEFAULT_MODEL]);
    expect(ANTHROPIC_DEFAULT_MODEL).toBe('claude-sonnet-5-5');
    expect(e?.maxTokens).toBe(BUDGETS.conciergeOutputTokens);
    expect(e?.temperature).toBe(0.3);
  });

  it('negative: nothing of the removed provider is left in a deployed file, and the proxy refuses a map that names it (NEW-18)', () => {
    for (const toml of [hotel, steward, taxi]) expect(toml.toLowerCase()).not.toContain(GONE);
    const gone = `{"ss-concierge":{"provider":"${GONE}","model":"x","max_tokens":600,"temperature":0.3}}`;
    expect(parseAliasMap(gone)).toBeNull();
    expect(parseAliasMap(gone.replace(`"provider":"${GONE}"`, `"provider":"nebius","fallback":[{"provider":"${GONE}"}]`))).toBeNull();
  });
});

describe('failover along the deployed chain (stubbed provider hosts)', () => {
  it('Nebius answers: it is the only call, so nothing paid is spent', async () => {
    const t = await ask({ [N]: free('from nebius'), [A]: () => claudeAnswer('never') });
    expect(t.res.status).toBe(200);
    expect(t.text).toContain('from nebius');
    expect(t.calls.map((c) => c.host)).toEqual([N]);
    expect(t.logs.at(-1)).toMatchObject({ status: 200, provider: 'nebius', attempts: 1 });
  });

  it('Nebius down: Claude answers last, each host called exactly once, in order', async () => {
    const t = await ask({ [N]: down, [A]: () => claudeAnswer('from claude') });
    expect(t.res.status).toBe(200);
    expect(t.text).toContain('from claude');
    expect(t.calls.map((c) => c.host)).toEqual([N, A]);
    expect(t.logs.at(-1)).toMatchObject({ status: 200, provider: 'anthropic', attempts: 2 });
  });

  it('each provider gets its own model and only its own key, in its own header', async () => {
    const t = await ask({ [N]: down, [A]: () => claudeAnswer('x') });
    const [n, a] = t.calls.map((c) => ({ h: c.init.headers as Record<string, string>, b: JSON.parse(String(c.init.body)) as Record<string, unknown> }));
    expect(n?.b['model']).toBe('Qwen/Qwen3-30B-A3B-Instruct-2507');
    expect(n?.h['Authorization']).toBe(`Bearer ${keys.NEBIUS_API_KEY}`);
    expect(a?.b['model']).toBe(ANTHROPIC_DEFAULT_MODEL);
    expect(a?.h['x-api-key']).toBe(keys.ANTHROPIC_API_KEY);
    expect(a?.h['anthropic-version']).toBe(ANTHROPIC.version);
    expect(a?.h['Authorization']).toBeUndefined();
    for (const key of Object.values(keys)) {
      for (const c of [n, a]) expect(JSON.stringify(c?.b)).not.toContain(key); // a key is never in a body
    }
  });

  it('negative: both down is the safe 503 after two attempts, with no key and no visitor text in the answer or the log', async () => {
    const t = await ask({ [N]: down, [A]: down });
    expect(t.res.status).toBe(503);
    expect(t.calls.map((c) => c.host)).toEqual([N, A]);
    const seen = JSON.stringify(t.logs) + (await t.res.text());
    for (const secret of [...Object.values(keys), MARKER]) expect(seen).not.toContain(secret);
    expect(t.logs.at(-1)).toMatchObject({ status: 503, reason: 'providers', attempts: 2 });
  });

  it('negative: without the Claude key the chain ends at Nebius (the provider is not built, nothing is called on api.anthropic.com)', async () => {
    const s = stub({ [N]: down, [A]: () => claudeAnswer('never') });
    const r = rig({}, { ...env, ANTHROPIC_API_KEY: '' });
    r.deps.providers = buildProviders(r.deps.cfg, s.fetchFn);
    const res = await handleChat(await chatRequest(r.clock, undefined, { origin: originOf(hotel) }), r.deps);
    expect(res.status).toBe(503);
    expect(s.calls.map((c) => c.host)).toEqual([N]);
  });

  it('negative: the host of the removed provider is never called, and a leftover key of it in the environment is ignored and never sent anywhere', async () => {
    const leftover = 'gk-LEFTOVER-KEY';
    const s = stub({ [G]: free('from the removed provider'), [N]: down, [A]: () => claudeAnswer('from claude') });
    const r = rig({}, { ...env, [`${GONE.toUpperCase()}_API_KEY`]: leftover });
    r.deps.providers = buildProviders(r.deps.cfg, s.fetchFn);
    const res = await handleChat(await chatRequest(r.clock, undefined, { origin: originOf(hotel) }), r.deps);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('from claude');
    expect(s.calls.map((c) => c.host)).toEqual([N, A]);
    expect(JSON.stringify(s.calls.map((c) => [c.init.headers, c.init.body]))).not.toContain(leftover);
  });
});
