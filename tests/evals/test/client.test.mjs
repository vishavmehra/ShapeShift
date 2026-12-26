// Unit tests for the proxy client (SSE parsing, sessions, retries) and the start-up check, with a fake fetch.
import { describe, expect, it } from 'vitest';
import { LIVE_DEFAULT_LIMIT, limitFor } from '../lib/live-limit.mjs';
import { preflight } from '../lib/preflight.mjs';
import { createClient, parseSse, ProxyError } from '../lib/proxy-client.mjs';

const frame = (obj) => `data: ${JSON.stringify(obj)}\n\n`;
const textSse = (text) => frame({ choices: [{ delta: { content: text }, finish_reason: null }] }) + frame({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { total_tokens: 3 } }) + 'data: [DONE]\n\n';

describe('parseSse', () => {
  it('joins content pieces, reads the finish reason, the usage and DONE', () => {
    const v = parseSse(textSse('Hel') + textSse('lo'));
    expect(v.content).toBe('Hello');
    expect(v.finishReason).toBe('stop');
    expect(v.usage).toEqual({ total_tokens: 3 });
    expect(v.done).toBe(true);
  });

  it('assembles a tool call that arrives in two pieces', () => {
    const sse = frame({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', function: { name: 'rates_desk', arguments: '' } }] } }] })
      + frame({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '{"request":"x"}' } }] }, finish_reason: 'tool_calls' }] });
    const v = parseSse(sse);
    expect(v.toolCalls).toEqual([{ id: 'c1', name: 'rates_desk', arguments: '{"request":"x"}' }]);
    expect(v.finishReason).toBe('tool_calls');
  });

  it('skips lines that are not data and data that is not JSON', () => {
    expect(parseSse(': keep-alive\n\ndata: {oops\n\n' + textSse('ok')).content).toBe('ok');
  });
});

/** A fake proxy: /session hands out a numbered cookie, chat answers from a queue of statuses. */
function fakeProxy({ statuses = [], text = 'hi', mock = true } = {}) {
  const seen = { sessions: 0, chats: [], cookies: [] };
  const queue = [...statuses];
  const fetchImpl = async (url, init = {}) => {
    if (url.endsWith('/llm/v1/session')) {
      seen.sessions += 1;
      return new Response(null, { status: 204, headers: { 'set-cookie': `ss_sid=s${seen.sessions}; Path=/` } });
    }
    seen.chats.push(init.body);
    seen.cookies.push(init.headers.Cookie);
    const status = queue.shift() ?? 200;
    if (status !== 200) return new Response('slow down', { status });
    return new Response(textSse(text), { status: 200, headers: mock ? { 'x-nsdeploy-llm-route': 'mock' } : {} });
  };
  return { seen, fetchImpl };
}
const options = (proxy, extra = {}) => ({ base: 'https://site.test', fetchImpl: proxy.fetchImpl, retryWaitMs: 1, sleep: async () => {}, ...extra });

describe('createClient', () => {
  it('sends the origin and cookie, and reports a mock route', async () => {
    const proxy = fakeProxy();
    const client = createClient(options(proxy));
    const r = await client.chat('{"a":1}');
    expect(r.content).toBe('hi');
    expect(r.route).toBe('mock');
    expect(proxy.seen.cookies).toEqual(['ss_sid=s1']);
  });

  it('reports a real route when the mock header is absent', async () => {
    const client = createClient(options(fakeProxy({ mock: false })));
    expect((await client.chat('{}')).route).toBe('real');
  });

  it('takes a fresh session after the allowed number of calls', async () => {
    const proxy = fakeProxy();
    const client = createClient(options(proxy, { sessionCalls: 2 }));
    for (let i = 0; i < 5; i += 1) await client.chat('{}');
    expect(proxy.seen.sessions).toBe(3);
    expect(proxy.seen.cookies).toEqual(['ss_sid=s1', 'ss_sid=s1', 'ss_sid=s2', 'ss_sid=s2', 'ss_sid=s3']);
  });

  it('waits and retries on 429 with a fresh session, then succeeds', async () => {
    const proxy = fakeProxy({ statuses: [429, 429] });
    const waits = [];
    const client = createClient(options(proxy, { onWait: (m) => waits.push(m) }));
    expect((await client.chat('{}')).content).toBe('hi');
    expect(client.stats.retries).toBe(2);
    expect(waits).toHaveLength(2);
    expect(proxy.seen.sessions).toBe(3);
  });

  it('gives up after the retries and throws a ProxyError with the status', async () => {
    const client = createClient(options(fakeProxy({ statuses: [429, 429, 429, 429] }), { retries: 3 }));
    await expect(client.chat('{}')).rejects.toMatchObject({ name: 'ProxyError', status: 429 });
  });

  it('throws a ProxyError at once on another error status', async () => {
    const client = createClient(options(fakeProxy({ statuses: [503] })));
    await expect(client.chat('{}')).rejects.toBeInstanceOf(ProxyError);
  });

  it('leaves the minimum interval between calls, and never waits before the first', async () => {
    let t = 0;
    const waits = [];
    const sleep = async (ms) => { waits.push(ms); t += ms; };
    const client = createClient({ ...options(fakeProxy()), minIntervalMs: 6500, now: () => t, sleep });
    await client.chat('{}');
    t += 2000; // the model loop took two seconds
    await client.chat('{}');
    await client.chat('{}');
    expect(waits).toEqual([4500, 6500]);
  });

  it('fails clearly when no session cookie can be had', async () => {
    const fetchImpl = async () => new Response(null, { status: 403 });
    const client = createClient({ base: 'https://site.test', fetchImpl });
    await expect(client.chat('{}')).rejects.toThrow(/no session cookie/);
  });
});

describe('how many cases a run covers (NEW-18)', () => {
  it('a live run is five cases unless it is widened', () => {
    expect(LIVE_DEFAULT_LIMIT).toBe(5);
    expect(limitFor('live', {})).toBe(5);
    expect(limitFor('live', { limit: 2 })).toBe(2);
    expect(limitFor('live', { only: ['facts'] })).toBeUndefined();
    expect(limitFor('live', { all: true })).toBeUndefined();
  });

  it('a mock run has no default limit', () => {
    expect(limitFor('mock', {})).toBeUndefined();
    expect(limitFor('mock', { limit: 3 })).toBe(3);
  });
});

describe('preflight', () => {
  const clientWith = (providers, status = 200, ok = true) => ({ health: async () => ({ status, body: { ok, ...(providers ? { providers } : {}) } }) });

  it('mock mode accepts a mock-only proxy', async () => {
    await expect(preflight(clientWith({ mock: 'ok' }), 'mock')).resolves.toBeUndefined();
  });

  it('mock mode refuses a proxy with real providers, so no quota is spent', async () => {
    await expect(preflight(clientWith({ nebius: 'ok', mock: 'ok' }), 'mock')).rejects.toThrow(/Refusing to spend quota/);
  });

  it('mock mode refuses a deployed proxy that hides its providers', async () => {
    await expect(preflight(clientWith(undefined), 'mock')).rejects.toThrow(/did not say which providers/);
  });

  it('live mode refuses a mock proxy', async () => {
    await expect(preflight(clientWith({ mock: 'ok' }), 'live')).rejects.toThrow(/mock mode/);
  });

  it('live mode refuses an unhealthy proxy and accepts a healthy real one', async () => {
    await expect(preflight(clientWith({ nebius: 'ok' }, 503, false), 'live')).rejects.toThrow(/not healthy/);
    await expect(preflight(clientWith({ nebius: 'ok' }), 'live')).resolves.toBeUndefined();
  });

  it('live mode goes to Nebius: a local proxy without a Nebius key is refused, so the paid fallback cannot answer by accident', async () => {
    await expect(preflight(clientWith({ nebius: 'unconfigured', anthropic: 'ok' }), 'live')).rejects.toThrow(/Nebius/);
    await expect(preflight(clientWith({ anthropic: 'ok' }), 'live')).rejects.toThrow(/Nebius/);
    await expect(preflight(clientWith({ nebius: 'ok', anthropic: 'ok' }), 'live')).resolves.toBeUndefined();
  });

  it('live mode against a deployed proxy that hides its providers is allowed: the chain decides', async () => {
    await expect(preflight(clientWith(undefined), 'live')).resolves.toBeUndefined();
  });

  it('says how to start the proxy when it cannot be reached', async () => {
    const down = { health: async () => { throw new Error('ECONNREFUSED'); } };
    await expect(preflight(down, 'mock')).rejects.toThrow(/npm run dev:mock/);
  });
});
