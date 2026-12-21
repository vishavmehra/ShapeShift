// Provider path: alias params, failover before the first byte only, breaker, mock, logging.
import { describe, expect, it, vi } from 'vitest';
import { handleChat } from '../src/handler';
import { makeLog } from '../src/log';
import { buildProviders } from '../src/providers';
import {
  IP, KEY, MARKER, chatRequest, cookie, fake, hangingProvider, midStreamFailProvider, okProvider,
  rig, runtimeRead, sseResponse, statusProvider, testConfig, textFrame,
} from './helpers';
import type { Rig } from './helpers';

const go = async (r: Rig, body?: Parameters<typeof chatRequest>[1], opts?: Parameters<typeof chatRequest>[2]) =>
  handleChat(await chatRequest(r.clock, body, opts), r.deps);
const drain = async (r: Rig) => {
  const res = await go(r);
  return { status: res.status, text: await res.text() };
};

describe('what reaches the provider', () => {
  it('alias params win; the client cannot set model, caps, response_format or extra fields', async () => {
    const p = okProvider();
    const r = rig({ gemini: p.call });
    const res = await go(r, {
      model: 'ss-concierge', stream: true, max_tokens: 99_999, temperature: 2,
      response_format: { type: 'json_object' }, user: 'x', n: 5,
      messages: [{ role: 'user', content: 'q' }],
    });
    await res.text();
    expect(p.seen).toHaveLength(1);
    expect(p.seen[0]).toEqual({ model: 'gemini-test', maxTokens: 600, temperature: 0.3, messages: [{ role: 'user', content: 'q' }] });
  });

  it('passes tools, tool_choice and unknown message fields (Gemini extra_content) through untouched', async () => {
    const p = okProvider();
    const r = rig({ gemini: p.call });
    const messages = [
      { role: 'user', content: 'q' },
      {
        role: 'assistant', content: null,
        tool_calls: [{ id: 'c1', type: 'function', function: { name: 'f', arguments: '{}' }, extra_content: { google: { thought_signature: 'SIG' } } }],
      },
      { role: 'tool', tool_call_id: 'c1', name: 'f', content: 'r' },
    ];
    const tools = [{ type: 'function', function: { name: 'f', parameters: { type: 'object' } } }];
    await (await go(r, { model: 'ss-concierge', stream: true, messages, tools, tool_choice: 'auto' })).text();
    expect(p.seen[0]?.messages).toEqual(messages);
    expect(p.seen[0]?.tools).toEqual(tools);
    expect(p.seen[0]?.toolChoice).toBe('auto');
  });

  it('D-43: only ss-concierge is served; ss-writer and ss-planner get 400 even when the map names them', async () => {
    const p = okProvider();
    const r = rig({ gemini: p.call }); // test map names ss-concierge and ss-writer
    for (const model of ['ss-writer', 'ss-planner']) {
      const res = await go(r, { model, stream: true, messages: [{ role: 'user', content: 'q' }] });
      expect(res.status, model).toBe(400);
    }
    expect(p.seen).toHaveLength(0);
    await (await go(r)).text();
    expect(p.seen).toHaveLength(1);
  });
});

describe('failover: once, and only before the first byte', () => {
  it('primary 500 -> fallback serves; each provider called exactly once', async () => {
    const a = statusProvider(500);
    const b = okProvider('from fallback');
    const r = rig({ gemini: a.call, 'workers-ai': b.call });
    const { status, text } = await drain(r);
    expect(status).toBe(200);
    expect(text).toContain('from fallback');
    expect(a.seen).toHaveLength(1);
    expect(b.seen).toHaveLength(1);
    expect(b.seen[0]?.model).toBe('llama-test'); // the fallback's own model
    expect(r.logs.at(-1)).toMatchObject({ status: 200, provider: 'workers-ai', attempts: 2 });
  });

  it.each([
    ['network error', () => fake(() => { throw new Error('socket'); })],
    ['empty 200 body', () => fake(() => new Response(null, { status: 200 }))],
    ['429 from provider', () => statusProvider(429)],
    ['400 from provider', () => statusProvider(400)],
    ['stream that ends before any byte', () => fake(() => sseResponse([]))],
  ])('fails over on %s', async (_n, make) => {
    const b = okProvider('B');
    const r = rig({ gemini: make().call, 'workers-ai': b.call });
    expect((await drain(r)).text).toContain('B');
    expect(b.seen).toHaveLength(1);
  });

  it('fails over when the primary stays silent past SS_FIRST_BYTE_MS', async () => {
    const a = hangingProvider();
    const b = okProvider('B');
    const r = rig({ gemini: a.call, 'workers-ai': b.call }, { SS_FIRST_BYTE_MS: '30' });
    expect((await drain(r)).text).toContain('B');
    expect(a.seen).toHaveLength(1);
  });

  it('both providers failing -> 503, and no third attempt', async () => {
    const a = statusProvider(503);
    const b = statusProvider(502);
    const r = rig({ gemini: a.call, 'workers-ai': b.call });
    const { status } = await drain(r);
    expect(status).toBe(503);
    expect(a.seen.length + b.seen.length).toBe(2);
    expect(r.logs.at(-1)).toMatchObject({ status: 503, attempts: 2, providerStatus: 502 });
  });

  it('NO failover after the first byte: the stream carries an error frame, then errors', async () => {
    const a = midStreamFailProvider();
    const b = okProvider('B');
    const r = rig({ gemini: a.call, 'workers-ai': b.call });
    const res = await go(r);
    expect(res.status).toBe(200);
    const reader = res.body?.getReader();
    const dec = new TextDecoder();
    const first = await reader?.read();
    expect(dec.decode(first?.value)).toContain('partial');
    const second = await reader?.read();
    expect(dec.decode(second?.value)).toContain('"type":"stream_error"');
    await expect(reader?.read()).rejects.toThrow(); // the runtime's read throws: no silent truncation
    expect(b.seen).toHaveLength(0); // the fallback was never asked
    expect(r.logs.at(-1)).toMatchObject({ status: 200, outcome: 'stream_error', provider: 'gemini' });
    expect(r.core.snapshot().breakers['gemini']?.fails).toBe(1); // counted against the breaker
  });

  it('the runtime ignores the error frame (no choices) rather than mistaking it for content', async () => {
    const r = rig({ gemini: midStreamFailProvider().call });
    const res = await go(r);
    const reader = res.body?.getReader();
    let text = '';
    try {
      for (let x = await reader?.read(); x && !x.done; x = await reader?.read()) text += new TextDecoder().decode(x.value);
    } catch { /* expected */ }
    expect(runtimeRead(text).content).toBe('partial'); // llm.js:202 `if (!choice) return`
  });

  it('a client that leaves mid-stream cancels upstream and is not a provider failure', async () => {
    let cancelled = false;
    const slow = fake(() => new Response(new ReadableStream<Uint8Array>({
      start(c) { c.enqueue(new TextEncoder().encode(textFrame('x'))); },
      cancel() { cancelled = true; },
    })));
    const r = rig({ gemini: slow.call });
    const res = await go(r);
    const reader = res.body?.getReader();
    await reader?.read();
    await reader?.cancel();
    expect(cancelled).toBe(true);
    expect(r.logs.at(-1)?.outcome).toBe('client_abort');
    expect(r.core.snapshot().breakers['gemini']?.fails).toBe(0);
  });
});

describe('circuit breaker through the handler', () => {
  it('3 failures open it; the provider is skipped; half-open probes once; success closes', async () => {
    const bad = statusProvider(500);
    const good = okProvider('B');
    const r = rig({ gemini: bad.call, 'workers-ai': good.call });
    for (let i = 0; i < 3; i++) await drain(r);
    expect(bad.seen).toHaveLength(3);
    await drain(r); // breaker open: primary is not even tried
    expect(bad.seen).toHaveLength(3);
    expect(good.seen).toHaveLength(4);

    r.clock.t += 60_000; // half-open: exactly one probe
    await drain(r);
    expect(bad.seen).toHaveLength(4);
    await drain(r); // probe failed -> open again
    expect(bad.seen).toHaveLength(4);

    r.clock.t += 60_000;
    const healed = okProvider('A');
    r.deps.providers.gemini = healed.call;
    expect((await drain(r)).text).toContain('A'); // probe succeeds
    expect((await drain(r)).text).toContain('A'); // closed: primary serves again
    expect(healed.seen).toHaveLength(2);
  });

  it('request-shaped 400s fail over but never trip the breaker', async () => {
    const picky = statusProvider(400);
    const r = rig({ gemini: picky.call, 'workers-ai': okProvider().call });
    for (let i = 0; i < 5; i++) await drain(r);
    expect(picky.seen).toHaveLength(5); // still being tried
    expect(r.core.snapshot().breakers['gemini']?.openedAt ?? null).toBeNull();
  });
});

describe('mock provider through the handler', () => {
  const withMock = () => {
    const base = rig({});
    const cfg = testConfig({ SS_MOCK_PROVIDER: 'true', SS_ALIAS_MAP: '' });
    base.deps.cfg = cfg;
    base.deps.providers = buildProviders(cfg);
    return base;
  };

  it('serves the runtime format, is flagged as a mock, and the usage tap reads counts', async () => {
    const r = withMock();
    const res = await go(r);
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toMatch(/^text\/event-stream/);
    expect(res.headers.get('X-Nsdeploy-LLM-Route')).toBe('mock'); // llm.js:152-154
    const v = runtimeRead(await res.text());
    expect(v.done).toBe(true);
    expect(v.finishReason).toBe('stop');
    expect(v.content.length).toBeGreaterThan(0);
    const usage = v.usage as { prompt_tokens: number; completion_tokens: number };
    expect(r.logs.at(-1)).toMatchObject({ provider: 'mock', tokensIn: usage.prompt_tokens, tokensOut: usage.completion_tokens });
  });
});

describe('logging: counts and latency only (docs/security.md §9H)', () => {
  const SECRET_ANSWER = 'ANSWER-TEXT-7771';

  it('no request or response text, cookie, IP or key reaches any log entry, on any path', async () => {
    const dead = rig({ gemini: statusProvider(500).call, 'workers-ai': statusProvider(500).call }); // the 503 path
    await go(dead, { model: 'ss-concierge', stream: true, messages: [{ role: 'user', content: MARKER }] });
    const r = rig({
      gemini: fake((req) => (req.tools ? statusProvider(500).call(req, new AbortController().signal) : sseResponse([textFrame(SECRET_ANSWER), 'data: [DONE]\n\n']))).call,
      'workers-ai': midStreamFailProvider().call,
    });
    const ck = await cookie(r.clock.t);
    const tools = [{ type: 'function', function: { name: MARKER } }];
    const msg = (content: string) => ({ model: 'ss-concierge', stream: true, messages: [{ role: 'user', content }] });
    // success, 401, 403, 400, 413, 429, 503, failover into a mid-stream failure
    await (await go(r, msg(MARKER), { cookie: ck })).text();
    await go(r, msg(MARKER), { cookie: null });
    await go(r, msg(MARKER), { origin: 'https://evil.test' });
    await go(r, { model: MARKER, stream: true, messages: [{ role: 'user', content: MARKER }] });
    await go(r, { model: 'ss-concierge', stream: true, messages: [{ role: 'user', content: MARKER.repeat(9000) }] });
    const res = await go(r, { model: 'ss-concierge', stream: true, messages: [{ role: 'user', content: MARKER }], tools }, { cookie: ck });
    await res.text().catch(() => undefined);
    for (let i = 0; i < 8; i++) await go(r, msg(MARKER), { cookie: ck }).then((x) => x.text()).catch(() => undefined);

    const all = [...r.logs, ...dead.logs];
    expect(all.map((e) => e.status)).toEqual(expect.arrayContaining([200, 400, 401, 403, 413, 429, 503]));
    const dump = JSON.stringify(all);
    for (const leak of [MARKER, SECRET_ANSWER, KEY, IP, ck.slice('ss_sid='.length), 'ss_sid', 'Bearer', 'cf-token']) {
      expect(dump, `leaked ${leak}`).not.toContain(leak);
    }
    for (const e of all) {
      for (const [k, v] of Object.entries(e)) {
        expect(['string', 'number', 'object'], k).toContain(typeof v); // null is the only object
        if (typeof v === 'string' && k === 'visitor') expect(v).toMatch(/^[0-9a-f]{16}$/);
      }
    }
  });

  it('the default sink writes sanitised JSON lines only; nothing else uses console', async () => {
    const lines: string[] = [];
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m).mockImplementation((...a: unknown[]) => void lines.push(`${m}:${a.join(' ')}`)));
    try {
      const r = rig({ gemini: okProvider(SECRET_ANSWER).call });
      r.deps.log = makeLog();
      await (await go(r)).text();
      await go(r, undefined, { cookie: null });
    } finally {
      spies.forEach((s) => s.mockRestore());
    }
    expect(lines.length).toBe(2);
    expect(lines.every((l) => l.startsWith('log:{'))).toBe(true);
    for (const leak of [MARKER, SECRET_ANSWER, KEY, IP]) expect(lines.join('\n')).not.toContain(leak);
  });

  it('logs the allowed fields: alias, provider, status, latency, token counts, hashed visitor', async () => {
    const r = rig({ gemini: fake(() => sseResponse([textFrame('a'), frameWithUsage(11, 5), 'data: [DONE]\n\n'])).call });
    await (await go(r)).text();
    expect(r.logs.at(-1)).toMatchObject({
      event: 'chat', alias: 'ss-concierge', provider: 'gemini', status: 200, tokensIn: 11, tokensOut: 5, outcome: 'ok', attempts: 1,
    });
    expect(typeof r.logs.at(-1)?.latencyMs).toBe('number');
  });
});

function frameWithUsage(inTok: number, outTok: number): string {
  return `data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: inTok, completion_tokens: outTok } })}\n\n`;
}
