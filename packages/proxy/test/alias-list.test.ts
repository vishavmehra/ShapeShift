// D-101: an alias fallback is an ordered list of up to 2 entries; the single-object form still works.
// Failover stays once per entry and only before the first byte. /llm/health follows D-96 over the whole chain.
import { describe, expect, it } from 'vitest';
import { parseAliasMap } from '../src/alias';
import { ANTHROPIC_DEFAULT_MODEL } from '../src/config';
import { handleChat } from '../src/handler';
import { handleHealth } from '../src/health';
import {
  chatRequest, fake, midStreamFailProvider, okProvider, rig, statusProvider,
} from './helpers';
import type { Rig } from './helpers';

const base = { max_tokens: 600, temperature: 0.3 };
const parse = (entry: Record<string, unknown>) => parseAliasMap(JSON.stringify({ 'ss-concierge': { ...base, ...entry } }));
const g = { provider: 'nebius', model: 'g-1' };
const n = { provider: 'nvidia', model: 'n-1' };
const w = { provider: 'workers-ai', model: 'w-1' };

describe('alias fallback list', () => {
  it('accepts the single-object form and a list of one or two, in order', () => {
    expect(parse({ ...g, fallback: n })?.get('ss-concierge')?.fallbacks).toEqual([n]);
    expect(parse({ ...g, fallback: [n] })?.get('ss-concierge')?.fallbacks).toEqual([n]);
    expect(parse({ ...g, fallback: [n, w] })?.get('ss-concierge')?.fallbacks).toEqual([n, w]);
    expect(parse(g)?.get('ss-concierge')?.fallbacks ?? []).toEqual([]);
  });

  it('rejects three entries, a bad entry, a non-object entry and a mock fallback', () => {
    expect(parse({ ...g, fallback: [n, w, { provider: 'anthropic', model: 'v-1' }] })).toBeNull();
    expect(parse({ ...g, fallback: [n, { provider: 'nope', model: 'x' }] })).toBeNull();
    expect(parse({ ...g, fallback: [n, 'workers-ai'] })).toBeNull();
    expect(parse({ ...g, fallback: [{ provider: 'mock', model: 'x' }] })).toBeNull();
    expect(parse({ ...g, fallback: [n, { provider: 'workers-ai' }] })).toBeNull(); // only anthropic has a default model
  });

  it('anthropic may leave out the model: it gets the default (D-101)', () => {
    expect(parse({ ...g, fallback: [n, { provider: 'anthropic' }] })?.get('ss-concierge')?.fallbacks?.[1]).toEqual({
      provider: 'anthropic', model: ANTHROPIC_DEFAULT_MODEL,
    });
    expect(parse({ provider: 'anthropic', ...base })?.get('ss-concierge')?.model).toBe(ANTHROPIC_DEFAULT_MODEL);
  });
});

const MAP = JSON.stringify({ 'ss-concierge': { ...base, ...g, fallback: [n, w] } });
const go = async (r: Rig) => handleChat(await chatRequest(r.clock), r.deps);

describe('failover along the list: once per entry, only before the first byte', () => {
  it('primary and first fallback fail before any byte: the second fallback answers; each is called once', async () => {
    const a = statusProvider(500);
    const b = statusProvider(529);
    const c = okProvider('from the third');
    const r = rig({ nebius: a.call, nvidia: b.call, 'workers-ai': c.call }, { SS_ALIAS_MAP: MAP });
    const res = await go(r);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('from the third');
    expect([a.seen.length, b.seen.length, c.seen.length]).toEqual([1, 1, 1]);
    expect([a.seen[0]?.model, b.seen[0]?.model, c.seen[0]?.model]).toEqual(['g-1', 'n-1', 'w-1']);
    expect(r.logs.at(-1)).toMatchObject({ status: 200, provider: 'workers-ai', attempts: 3 });
  });

  it('every entry failing gives the safe 503 after exactly three attempts', async () => {
    const ps = [statusProvider(500), statusProvider(500), statusProvider(401)];
    const r = rig({ nebius: ps[0]!.call, nvidia: ps[1]!.call, 'workers-ai': ps[2]!.call }, { SS_ALIAS_MAP: MAP });
    const res = await go(r);
    expect(res.status).toBe(503);
    expect(r.logs.at(-1)).toMatchObject({ status: 503, reason: 'providers', attempts: 3, providerStatus: 401 });
  });

  it('an entry that already sent a byte is never replaced: the later entries are not called', async () => {
    const a = midStreamFailProvider();
    const b = okProvider('never');
    const c = okProvider('never');
    const r = rig({ nebius: a.call, nvidia: b.call, 'workers-ai': c.call }, { SS_ALIAS_MAP: MAP });
    const res = await go(r);
    await res.text().catch(() => undefined);
    expect(b.seen).toHaveLength(0);
    expect(c.seen).toHaveLength(0);
  });

  it('an unconfigured entry in the middle is skipped without an attempt', async () => {
    const a = statusProvider(500);
    const c = okProvider('third');
    const r = rig({ nebius: a.call, 'workers-ai': c.call }, { SS_ALIAS_MAP: MAP }); // nvidia has no key
    const res = await go(r);
    expect(res.status).toBe(200);
    await res.text(); // the log line is written when the stream ends
    expect(r.logs.at(-1)).toMatchObject({ provider: 'workers-ai', attempts: 2 });
  });
});

describe('health over a two-entry fallback list (D-96)', () => {
  const trip = async (r: Rig, provider: 'nebius' | 'nvidia' | 'workers-ai') => {
    for (let i = 0; i < r.deps.cfg.limits.breakerFails; i++) await r.core.report({ provider, ok: false, limits: r.deps.cfg.limits });
  };
  const okOf = async (r: Rig) => ({ status: (await handleHealth(r.deps.cfg, r.deps.providers, r.deps.limiter)).status });
  const three = () => rig({ nebius: fake(() => new Response()).call, nvidia: fake(() => new Response()).call, 'workers-ai': fake(() => new Response()).call }, { SS_ALIAS_MAP: MAP, SS_ENV: 'production' });

  it('is ok while any entry of the chain is usable, and not when all three are open', async () => {
    const r = three();
    await trip(r, 'nebius');
    await trip(r, 'nvidia');
    expect(await okOf(r)).toEqual({ status: 200 }); // workers-ai still usable
    await trip(r, 'workers-ai');
    expect(await okOf(r)).toEqual({ status: 503 });
  });

  it('a provider outside the chain does not make it ok', async () => {
    const r = rig({ anthropic: fake(() => new Response()).call }, { SS_ALIAS_MAP: MAP });
    expect(await okOf(r)).toEqual({ status: 503 });
  });
});
