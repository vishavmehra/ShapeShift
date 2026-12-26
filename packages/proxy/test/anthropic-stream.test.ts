// D-101: Anthropic Messages stream -> OpenAI chat.completion.chunk stream (what runtime/llm.js:179-254 reads),
// failures before the first byte become a status the handler can fail over on, failures after it error the stream.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleChat } from '../src/handler';
import { PROPOSED } from '../src/config';
import { anthropicProvider } from '../src/providers/anthropic';
import { SseJson } from '../src/providers/anthropic-stream';
import type { UpstreamReq } from '../src/types';
import { FakeClock, KEY, MARKER, chatRequest, cookie, okProvider, rig, runtimeRead } from './helpers';

const enc = new TextEncoder();
const ev = (d: Record<string, unknown>) => `event: ${String(d['type'])}\ndata: ${JSON.stringify(d)}\n\n`;
const start = (input = 10, extra: Record<string, unknown> = {}) =>
  ev({ type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-sonnet-5-5', content: [], usage: { input_tokens: input, output_tokens: 1, ...extra } } });
const open = (index: number, block: Record<string, unknown>) => ev({ type: 'content_block_start', index, content_block: block });
const delta = (index: number, d: Record<string, unknown>) => ev({ type: 'content_block_delta', index, delta: d });
const close = (index: number) => ev({ type: 'content_block_stop', index });
const finish = (reason: string, out = 7) => ev({ type: 'message_delta', delta: { stop_reason: reason, stop_sequence: null }, usage: { output_tokens: out } }) + ev({ type: 'message_stop' });
const think = (index: number) => open(index, { type: 'thinking', thinking: '' }) + delta(index, { type: 'thinking_delta', thinking: `${MARKER} private thoughts` }) + delta(index, { type: 'signature_delta', signature: 'SIG-MARKER' }) + close(index);
const textBlock = (index: number, ...parts: string[]) => open(index, { type: 'text', text: '' }) + parts.map((t) => delta(index, { type: 'text_delta', text: t })).join('') + close(index);
const toolBlock = (index: number, id: string, name: string, ...json: string[]) =>
  open(index, { type: 'tool_use', id, name, input: {} }) + json.map((j) => delta(index, { type: 'input_json_delta', partial_json: j })).join('') + close(index);

const REQ: UpstreamReq = { model: 'claude-sonnet-5-5', maxTokens: 600, temperature: 0.3, messages: [{ role: 'user', content: 'hi' }] };
const bytes = (chunks: string[]) => new ReadableStream<Uint8Array>({ start(c) { for (const s of chunks) c.enqueue(enc.encode(s)); c.close(); } });
const upstream = (chunks: string[], status = 200) => () => Promise.resolve(new Response(bytes(chunks), { status }));
const run = async (chunks: string[]) => {
  const res = await anthropicProvider('k', upstream(chunks))(REQ, new AbortController().signal);
  const text = res.body ? await res.text().catch(() => '<errored>') : '';
  return { res, text, view: runtimeRead(text) };
};

describe('success: Messages events become OpenAI chunks', () => {
  it('text: content arrives, thinking and its signature never do, usage and DONE close the stream', async () => {
    const { res, text, view } = await run([start(10), think(0), textBlock(1, 'Hel', 'lo'), finish('end_turn', 7)]);
    expect(res.status).toBe(200);
    expect(view.content).toBe('Hello');
    expect(view.finishReason).toBe('stop');
    expect(view.done).toBe(true);
    expect(view.usage).toEqual({ prompt_tokens: 10, completion_tokens: 7, total_tokens: 17 });
    expect(text).not.toContain('private thoughts');
    expect(text).not.toContain('SIG-MARKER');
    expect(text).not.toContain('event:'); // plain OpenAI "data:" lines only
  });

  it('parallel tool calls: indexed deltas, ids and names intact, arguments concatenate to valid JSON', async () => {
    const { view } = await run([start(), think(0), toolBlock(1, 'toolu_a', 'price', '', '{"ro', 'om":"Garden"}'), toolBlock(2, 'toolu_b', 'view', '{"room":"Garden"}'), finish('tool_use')]);
    expect(view.finishReason).toBe('tool_calls');
    expect(view.toolCalls.map((t) => [t.id, t.name])).toEqual([['toolu_a', 'price'], ['toolu_b', 'view']]);
    expect(view.toolCalls.map((t) => JSON.parse(t.arguments))).toEqual([{ room: 'Garden' }, { room: 'Garden' }]);
  });

  it('text before a tool call, a fallback block and unknown block types are handled (the last two are never forwarded)', async () => {
    const { view, text } = await run([
      start(), open(0, { type: 'fallback', from: { model: 'a' }, to: { model: 'b' } }), close(0),
      open(1, { type: 'redacted_thinking', data: 'X' }), close(1),
      textBlock(2, 'Checking. '), toolBlock(3, 'toolu_c', 'price', '{}'), finish('tool_use'),
    ]);
    expect(view.content).toBe('Checking. ');
    expect(view.toolCalls).toEqual([{ id: 'toolu_c', name: 'price', arguments: '{}' }]);
    expect(text).not.toContain('redacted');
    expect(text).not.toContain('fallback');
  });

  it('stop reasons map: max_tokens to length, stop_sequence to stop', async () => {
    expect((await run([start(), textBlock(0, 'cut'), finish('max_tokens')])).view.finishReason).toBe('length');
    expect((await run([start(), textBlock(0, 'x'), finish('stop_sequence')])).view.finishReason).toBe('stop');
  });

  it('the first output frame carries the assistant role once; cache tokens count as input', async () => {
    const { text, view } = await run([start(5, { cache_read_input_tokens: 100, cache_creation_input_tokens: 20 }), textBlock(0, 'a', 'b'), finish('end_turn', 3)]);
    expect(text.match(/"role":"assistant"/g)).toHaveLength(1);
    expect(view.usage).toEqual({ prompt_tokens: 125, completion_tokens: 3, total_tokens: 128 });
  });

  it('is the same however the bytes are split, even one byte at a time, and tolerates CRLF and pings', async () => {
    const whole = start() + ev({ type: 'ping' }) + textBlock(0, 'Hello') + finish('end_turn');
    const one = await run([whole]);
    const split = await run([...whole].map((c) => c));
    const crlf = await run([whole.replace(/\n/g, '\r\n')]);
    expect(split.text).toBe(one.text);
    expect(crlf.text).toBe(one.text);
  });

  it('streams: the first text reaches the caller before the upstream message is finished', async () => {
    let push!: (s: string) => void;
    let end!: () => void;
    const body = new ReadableStream<Uint8Array>({ start(c) { push = (s) => c.enqueue(enc.encode(s)); end = () => c.close(); } });
    const call = anthropicProvider('k', () => Promise.resolve(new Response(body, { status: 200 })));
    let resolved = false;
    const p = call(REQ, new AbortController().signal).then((r) => ((resolved = true), r));
    push(start() + think(0));
    await new Promise((r) => setTimeout(r, 20));
    expect(resolved).toBe(false); // message_start and thinking alone are not output: nothing has been committed yet
    push(open(1, { type: 'text', text: '' }) + delta(1, { type: 'text_delta', text: 'Hi' }));
    const res = await p;
    const reader = res.body!.getReader();
    expect(new TextDecoder().decode((await reader.read()).value)).toContain('"content":"Hi"');
    push(close(1) + finish('end_turn'));
    end();
    let rest = '';
    for (let r = await reader.read(); !r.done; r = await reader.read()) rest += new TextDecoder().decode(r.value);
    expect(rest).toContain('[DONE]');
  });
});

describe('failure before any output: a status the handler can act on', () => {
  const status = async (chunks: string[]) => (await run(chunks)).res;

  it('HTTP errors keep their status and expose no body (provider text must never reach a visitor)', async () => {
    for (const s of [400, 401, 403, 429, 500, 529]) {
      const res = await anthropicProvider('k', () => Promise.resolve(new Response(`{"error":{"message":"${MARKER}"}}`, { status: s })))(REQ, new AbortController().signal);
      expect(res.status).toBe(s);
      expect(res.body === null ? '' : await res.text()).not.toContain(MARKER);
    }
  });

  it('an error event maps by its type: overloaded 529, rate limit 429, auth 401, permission 403, anything else 502', async () => {
    const err = (type: string) => start() + ev({ type: 'error', error: { type, message: MARKER } });
    expect((await status([err('overloaded_error')])).status).toBe(529);
    expect((await status([err('rate_limit_error')])).status).toBe(429);
    expect((await status([err('authentication_error')])).status).toBe(401);
    expect((await status([err('permission_error')])).status).toBe(403);
    expect((await status([err('api_error')])).status).toBe(502);
    expect((await status([err('something_new')])).status).toBe(502);
  });

  it('a refusal before any output is a request-shaped failure (422), never partial text', async () => {
    const res = await status([start(), think(0), finish('refusal')]);
    expect(res.status).toBe(422);
    expect(res.body).toBeNull();
  });

  it('thinking that used up max_tokens (no answer at all) is 422 too; an empty end_turn or a dead stream is a 502 fault', async () => {
    expect((await status([start(), think(0), finish('max_tokens')])).status).toBe(422);
    expect((await status([start(), finish('end_turn')])).status).toBe(502);
    expect((await status([start()])).status).toBe(502);
    expect((await status([])).status).toBe(502);
  });

  it('a stream that errors before output fails the call (the handler counts it as a fault)', async () => {
    const dead = () => Promise.resolve(new Response(new ReadableStream<Uint8Array>({ pull(c) { c.error(new Error('reset')); } }), { status: 200 }));
    await expect(anthropicProvider('k', dead)(REQ, new AbortController().signal)).rejects.toThrow();
  });
});

describe('resource bounds: no unbounded line, no upstream left running', () => {
  it('a data line that never ends is refused once it passes the line cap (the provider cannot make us buffer without bound)', async () => {
    const endless = 'data: ' + 'x'.repeat(PROPOSED.tapLineMax + 100); // no newline
    expect(() => new SseJson().push(enc.encode(endless))).toThrow();
    await expect(anthropicProvider('k', upstream([endless]))(REQ, new AbortController().signal)).rejects.toThrow(); // counted as a fault
  });

  it('a line just under the cap is fine', () => {
    expect(new SseJson().push(enc.encode('data: ' + '{"type":"ping"}'.padEnd(PROPOSED.tapLineMax - 50) + '\n'))).toHaveLength(1);
  });

  it('when the caller stops reading (client left), the upstream stream is cancelled', async () => {
    let cancelled = false;
    const open = new ReadableStream<Uint8Array>({
      start(c) { c.enqueue(enc.encode(start() + textBlock(0, 'Half'))); }, // never closes: the provider is still talking
      cancel() { cancelled = true; },
    });
    const res = await anthropicProvider('k', () => Promise.resolve(new Response(open, { status: 200 })))(REQ, new AbortController().signal);
    const reader = res.body!.getReader();
    await reader.read();
    expect(cancelled).toBe(false);
    await reader.cancel();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(cancelled).toBe(true);
  });

  it('a pre-output failure also cancels the upstream', async () => {
    let cancelled = false;
    const refusal = new ReadableStream<Uint8Array>({
      start(c) { c.enqueue(enc.encode(start() + finish('refusal'))); }, // stays open after the refusal
      cancel() { cancelled = true; },
    });
    const res = await anthropicProvider('k', () => Promise.resolve(new Response(refusal, { status: 200 })))(REQ, new AbortController().signal);
    expect(res.status).toBe(422);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(cancelled).toBe(true);
  });
});

describe('failure after output: the stream errors, it is never cut short silently', () => {
  const partial = start() + textBlock(0, 'Half an ans');
  const drain = async (chunks: string[]) => {
    const res = await anthropicProvider('k', upstream(chunks))(REQ, new AbortController().signal);
    const reader = res.body!.getReader();
    let got = '';
    try {
      for (let r = await reader.read(); !r.done; r = await reader.read()) got += new TextDecoder().decode(r.value);
      return { got, errored: false };
    } catch {
      return { got, errored: true };
    }
  };

  it('an error event after text errors the stream', async () => {
    const r = await drain([partial, ev({ type: 'error', error: { type: 'overloaded_error', message: MARKER } })]);
    expect(r.errored).toBe(true);
    expect(r.got).not.toContain(MARKER);
  });

  it('a refusal after text errors the stream (the caller adds the visible error frame)', async () => {
    expect((await drain([partial, finish('refusal')])).errored).toBe(true);
  });

  it('a cut stream with no message_delta errors; one cut only before message_stop is complete', async () => {
    expect((await drain([partial])).errored).toBe(true);
    const nearly = await drain([start(), textBlock(0, 'whole'), ev({ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 2 } })]);
    expect(nearly.errored).toBe(false);
    expect(nearly.got).toContain('[DONE]');
  });
});

describe('through the handler (D-101 failover and breaker rules)', () => {
  const MAP = JSON.stringify({ 'ss-concierge': { provider: 'anthropic', model: 'claude-sonnet-5-5', max_tokens: 600, temperature: 0.3, fallback: [{ provider: 'nebius', model: 'n-1' }] } });
  // The breaker cases make many requests, and every request costs several WebCrypto calls (cookie, HMAC, two hashes). On a busy machine
  // the old single 18-request case took 4.6 s against vitest's 5 s limit. So: one cookie for the whole block (every rig's FakeClock
  // starts at the same instant, so it verifies in each), one test per case, and the handler's timers (first byte, silence) faked so
  // no wall-clock timer can fire during a slow run. The limiter already runs on FakeClock, so nothing here waits in real time.
  let sid = '';
  beforeAll(async () => {
    sid = await cookie(new FakeClock().t);
  });
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  const go = async (r: ReturnType<typeof rig>) => handleChat(await chatRequest(r.clock, undefined, { cookie: sid }), r.deps);
  const claude = (chunks: string[], status = 200) => anthropicProvider(KEY, upstream(chunks, status));

  it('an answer is served, the log has counts only', async () => {
    const r = rig({ anthropic: claude([start(12), textBlock(0, MARKER.slice(0, 3)), finish('end_turn', 4)]) }, { SS_ALIAS_MAP: MAP });
    const res = await go(r);
    await res.text();
    expect(r.logs.at(-1)).toMatchObject({ status: 200, provider: 'anthropic', attempts: 1, outcome: 'ok', tokensIn: 12, tokensOut: 4 });
    expect(JSON.stringify(r.logs)).not.toContain(MARKER.slice(0, 3));
  });

  it('a refusal before output fails over to the next entry and is NOT a breaker fault', async () => {
    const next = okProvider('from nebius');
    const r = rig({ anthropic: claude([start(), finish('refusal')]), nebius: next.call }, { SS_ALIAS_MAP: MAP });
    for (let i = 0; i < 4; i++) {
      const res = await go(r);
      expect(await res.text()).toContain('from nebius');
    }
    expect((await r.deps.limiter.health()).breaker['anthropic'] ?? 'closed').toBe('closed');
  });

  // 401/403/429/529 are provider faults like any non-request-shaped status: each fails over AND feeds the breaker.
  // Only 400 and 422 (shaped by the request, or a refusal) fail over without counting.
  const errEvent = (type: string) => [ev({ type: 'error', error: { type, message: MARKER } })];
  const FAULTS: [string, string[], number][] = [
    ['http 401', [], 401], ['http 403', [], 403], ['http 429', [], 429], ['http 529', [], 529],
    ['event overloaded', errEvent('overloaded_error'), 200], ['event rate_limit', errEvent('rate_limit_error'), 200],
  ];
  it.each(FAULTS)('%s fails over and opens the breaker after SS_BREAKER_FAILS', async (name, chunks, status) => {
    const next = okProvider('from nebius');
    const r = rig({ anthropic: claude(chunks, status), nebius: next.call }, { SS_ALIAS_MAP: MAP });
    for (let i = 0; i < r.deps.cfg.limits.breakerFails; i++) expect(await (await go(r)).text(), name).toContain('from nebius');
    expect((await r.deps.limiter.health()).breaker['anthropic'], name).toBe('open');
    expect(next.seen).toHaveLength(r.deps.cfg.limits.breakerFails); // and each request was still answered by the fallback
  });

  const SHAPED: [string, string[]][] = [
    ['an invalid_request event', [ev({ type: 'error', error: { type: 'invalid_request_error', message: 'x' } })]],
    ['a refusal', [start(), finish('refusal')]],
  ];
  it.each(SHAPED)('%s (a 400 or 422 style failure) fails over but never opens the breaker', async (_name, chunks) => {
    const r = rig({ anthropic: claude(chunks), nebius: okProvider('from nebius').call }, { SS_ALIAS_MAP: MAP });
    for (let i = 0; i < r.deps.cfg.limits.breakerFails + 1; i++) expect(await (await go(r)).text()).toContain('from nebius');
    expect((await r.deps.limiter.health()).breaker['anthropic'] ?? 'closed').toBe('closed');
  });

  it('with no fallback left, a provider error text never reaches the visitor', async () => {
    const solo = JSON.stringify({ 'ss-concierge': { provider: 'anthropic', max_tokens: 600, temperature: 0.3 } });
    const bad = anthropicProvider(KEY, () => Promise.resolve(new Response(`{"error":{"message":"${MARKER}"}}`, { status: 529 })));
    const r = rig({ anthropic: bad }, { SS_ALIAS_MAP: solo });
    const res = await go(r);
    expect(res.status).toBe(503);
    expect(await res.text()).not.toContain(MARKER);
  });
});
