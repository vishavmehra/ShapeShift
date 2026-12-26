// Deterministic mock provider (SS_MOCK_PROVIDER=true, SS_ENV=local only). Same input, same bytes.
// It speaks the OpenAI streaming format the runtime reads (runtime/llm.js:179-254): `data: {json}`
// lines, delta.content pieces, delta.tool_calls in two pieces (name, then arguments), a final
// chunk with finish_reason and usage, then `data: [DONE]`. The logic mirrors the runtime's own
// browser mock (runtime/llm.js:16-46) so a tool loop ends after each tool was called once.
import type { ProviderCall, UpstreamReq } from '../types';
import { cannedAnswer, parseCanned } from './mock-canned';
import type { CannedSet } from './mock-canned';

export const MOCK_MODEL = 'neuro-san-mock-ss'; // matches /neuro-san-mock/ so llm.js:12-14 flags it as a mock
const CHARS_PER_TOKEN = 4; // usage estimate for the mock only
const SUMMARY_MAX_CHARS = 1_200; // same cut as the runtime's browser mock (llm.js:42-44)
const enc = new TextEncoder();

interface Msg { role?: unknown; name?: unknown; content?: unknown }
interface Fn { name?: unknown; parameters?: { required?: unknown; properties?: Record<string, unknown> } }

const text = (c: unknown): string => (typeof c === 'string' ? c : JSON.stringify(c ?? ''));

// What the mock "decides": call the first tool not yet called, else summarise tool results.
function decide(messages: Msg[], tools: unknown[]): { content: string; call?: { name: string; args: string } } {
  const called = new Set(messages.filter((m) => m.role === 'tool' && typeof m.name === 'string').map((m) => m.name));
  const fns = tools.map((t) => (t as { function?: Fn }).function).filter((f): f is Fn => typeof f?.name === 'string');
  const next = fns.find((f) => !called.has(f.name));
  const request = text([...messages].reverse().find((m) => m.role === 'user')?.content);
  if (next) {
    const args: Record<string, string> = {};
    const required = Array.isArray(next.parameters?.required) ? (next.parameters.required as string[]) : [];
    for (const n of required) args[n] = request;
    for (const n of ['request', 'inquiry', 'search_terms', 'query', 'input']) {
      if (next.parameters?.properties?.[n] || required.includes(n)) args[n] ??= request;
    }
    return { content: '', call: { name: next.name as string, args: JSON.stringify(args) } };
  }
  const results = messages.filter((m) => m.role === 'tool').map((m) => String(m.content ?? ''));
  return {
    content: results.length
      ? `(mock summary) Based on the tools I consulted: ${results.join(' ').slice(0, SUMMARY_MAX_CHARS)}`
      : '(mock) I have no grounded tool output to summarize for this request.',
  };
}

// `canned` (mock-canned.ts) replaces the whole decision: the answer is that text, with no tool call.
function frames(req: UpstreamReq, canned: string | null): string[] {
  const { content, call } = canned === null ? decide(req.messages as Msg[], req.tools ?? []) : { content: canned, call: undefined };
  const chunk = (delta: object, finish: string | null = null, extra: object = {}) =>
    `data: ${JSON.stringify({
      id: 'chatcmpl-mock', object: 'chat.completion.chunk', created: 0, model: MOCK_MODEL,
      choices: [{ index: 0, delta, finish_reason: finish }], ...extra,
    })}\n\n`;
  const out = [chunk({ role: 'assistant', content: '' })];
  for (const piece of content.match(/\S+\s*/g) ?? []) out.push(chunk({ content: piece }));
  if (call) {
    const id = `call_${call.name}`;
    out.push(chunk({ tool_calls: [{ index: 0, id, type: 'function', function: { name: call.name, arguments: '' } }] }));
    out.push(chunk({ tool_calls: [{ index: 0, function: { arguments: call.args } }] }));
  }
  const tokens = (s: string) => Math.ceil(s.length / CHARS_PER_TOKEN);
  const prompt = tokens(JSON.stringify(req.messages));
  const completion = tokens(content + (call?.args ?? ''));
  out.push(chunk({}, call ? 'tool_calls' : 'stop', {
    usage: { prompt_tokens: prompt, completion_tokens: completion, total_tokens: prompt + completion },
  }));
  out.push('data: [DONE]\n\n');
  return out;
}

// rawCanned: the SS_MOCK_CANNED binding (the contents of mocks/ss-concierge.json), or null for the plain deterministic mock.
// It is parsed once, on the first call; a file that does not parse is ignored and the mock answers as it always did.
export function makeMockProvider(rawCanned: string | null): ProviderCall {
  let set: Promise<CannedSet | null> | null = null;
  return async (req) => {
    let canned: string | null = null;
    if (rawCanned) {
      const loaded = await (set ??= parseCanned(rawCanned));
      const lastUser = [...(req.messages as Msg[])].reverse().find((m) => m.role === 'user');
      if (loaded && lastUser) canned = await cannedAnswer(loaded, text(lastUser.content));
    }
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        for (const f of frames(req, canned)) c.enqueue(enc.encode(f)); // one chunk per SSE frame
        c.close();
      },
    });
    return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
  };
}

export const mockProvider: ProviderCall = makeMockProvider(null);
