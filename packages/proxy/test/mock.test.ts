import { describe, expect, it } from 'vitest';
import { MOCK_MODEL, mockProvider } from '../src/providers/mock';
import type { UpstreamReq } from '../src/types';
import { runtimeRead } from './helpers';

const req = (messages: unknown[], tools?: unknown[]): UpstreamReq => ({
  model: 'mock', maxTokens: 600, temperature: 0.3, messages, ...(tools ? { tools } : {}),
});
const run = async (r: UpstreamReq) => (await mockProvider(r, new AbortController().signal)).text();
const tool = (name: string, required: string[] = ['request']) => ({
  type: 'function', function: { name, description: 'd', parameters: { type: 'object', properties: { request: { type: 'string' } }, required } },
});
const user = (content: string) => ({ role: 'user', content });

describe('mock provider streaming format (what runtime/llm.js:179-254 reads)', () => {
  it('plain answer: content deltas, stop, usage, [DONE]; flagged as a mock model', async () => {
    const v = runtimeRead(await run(req([user('hi')])));
    expect(v.content).toBe('(mock) I have no grounded tool output to summarize for this request.');
    expect(v.toolCalls).toEqual([]);
    expect(v.finishReason).toBe('stop');
    expect(v.done).toBe(true);
    expect(v.model).toBe(MOCK_MODEL);
    expect(v.model).toMatch(/neuro-san-mock/); // llm.js:12-14 isMockResponse
    expect(v.usage).toMatchObject({ prompt_tokens: expect.any(Number), completion_tokens: expect.any(Number) });
  });

  it('tool turn: a call in two pieces (name, then arguments), finish_reason tool_calls', async () => {
    const text = await run(req([user('free rooms?')], [tool('get_rooms')]));
    const v = runtimeRead(text);
    expect(v.toolCalls).toHaveLength(1);
    expect(v.toolCalls[0]).toMatchObject({ id: 'call_get_rooms', name: 'get_rooms' });
    expect(JSON.parse(v.toolCalls[0]?.arguments ?? '')).toEqual({ request: 'free rooms?' });
    expect(v.finishReason).toBe('tool_calls');
    expect(v.content).toBe('');
    // The two pieces really are separate frames, as a real provider streams them.
    const pieces = text.split('\n\n').filter((f) => f.includes('"tool_calls":['));
    expect(pieces).toHaveLength(2);
  });

  it('after the tool result it answers from the result; each tool is called once, in order', async () => {
    const tools = [tool('a'), tool('b')];
    const first = runtimeRead(await run(req([user('q')], tools)));
    expect(first.toolCalls[0]?.name).toBe('a');
    const second = runtimeRead(await run(req([user('q'), { role: 'tool', name: 'a', tool_call_id: 'call_a', content: 'RESULT-A' }], tools)));
    expect(second.toolCalls[0]?.name).toBe('b');
    const last = runtimeRead(await run(req([
      user('q'),
      { role: 'tool', name: 'a', content: 'RESULT-A' },
      { role: 'tool', name: 'b', content: 'RESULT-B' },
    ], tools)));
    expect(last.toolCalls).toEqual([]);
    expect(last.content).toContain('RESULT-A RESULT-B');
    expect(last.finishReason).toBe('stop');
  });

  it('is deterministic: same input, same bytes', async () => {
    const r = req([user('same')], [tool('a')]);
    expect(await run(r)).toBe(await run(r));
  });

  it('streams one SSE frame per chunk, each `data: {json}\\n\\n`, never emits extra_content', async () => {
    const res = await mockProvider(req([user('hello there friend')]), new AbortController().signal);
    const reader = res.body?.getReader();
    const dec = new TextDecoder();
    const chunks: string[] = [];
    for (let r = await reader?.read(); r && !r.done; r = await reader?.read()) chunks.push(dec.decode(r.value));
    expect(chunks.length).toBeGreaterThan(4);
    for (const c of chunks) {
      expect(c.startsWith('data: ')).toBe(true);
      expect(c.endsWith('\n\n')).toBe(true);
      expect(c).not.toContain('extra_content');
    }
    expect(chunks.at(-1)).toBe('data: [DONE]\n\n');
  });
});
