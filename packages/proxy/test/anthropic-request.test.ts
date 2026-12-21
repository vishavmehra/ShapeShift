// D-101: OpenAI chat request -> Anthropic Messages request. Shapes follow the claude-api reference (curl/examples.md,
// shared/tool-use-concepts.md): system is top level, tool results of one turn share ONE user message, tools are
// {name, description, input_schema}, no temperature, no thinking, output_config.effort low, fallbacks "default".
import { describe, expect, it } from 'vitest';
import { ANTHROPIC } from '../src/config';
import { anthropicProvider } from '../src/providers/anthropic';
import { toMessagesBody } from '../src/providers/anthropic-request';
import type { UpstreamReq } from '../src/types';

const tool = (name: string, parameters?: unknown) => ({ type: 'function', function: { name, description: `d-${name}`, ...(parameters ? { parameters } : {}) } });
const req = (o: Partial<UpstreamReq> = {}): UpstreamReq => ({ model: 'claude-opus-5-5', maxTokens: 600, temperature: 0.3, messages: [{ role: 'user', content: 'hi' }], ...o });
const body = (o?: Partial<UpstreamReq>) => toMessagesBody(req(o)) as Record<string, unknown>;
const msgs = (o?: Partial<UpstreamReq>) => body(o)['messages'] as { role: string; content: Record<string, unknown>[] }[];

describe('request body', () => {
  it('has exactly the fields this API version accepts for chat', () => {
    const b = body();
    expect(b).toEqual({
      model: 'claude-opus-5-5', max_tokens: 2048, stream: true,
      messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
      output_config: { effort: 'low' }, fallbacks: 'default',
    });
    for (const dropped of ['temperature', 'top_p', 'thinking', 'response_format', 'stream_options']) expect(b).not.toHaveProperty(dropped);
  });

  it('max_tokens is at least the floor that leaves room for always-on thinking, and keeps a larger alias value', () => {
    expect(body({ maxTokens: 64 })['max_tokens']).toBe(ANTHROPIC.minMaxTokens);
    expect(body({ maxTokens: 4000 })['max_tokens']).toBe(4000);
  });

  it('system and developer messages become one top-level system string', () => {
    const b = body({ messages: [{ role: 'system', content: 'be brief' }, { role: 'developer', content: [{ type: 'text', text: 'be kind' }] }, { role: 'user', content: 'hi' }] });
    expect(b['system']).toBe('be brief\n\nbe kind');
    expect(msgs({ messages: [{ role: 'system', content: 'x' }, { role: 'user', content: 'hi' }] }).map((m) => m.role)).toEqual(['user']);
  });

  it('text parts are kept, other parts and empty messages are dropped', () => {
    const m = msgs({ messages: [{ role: 'user', content: [{ type: 'text', text: 'a' }, { type: 'image_url', image_url: { url: 'x' } }, { type: 'text', text: 'b' }] }, { role: 'user', content: '' }] });
    expect(m).toEqual([{ role: 'user', content: [{ type: 'text', text: 'a\nb' }] }]);
  });
});

describe('tools', () => {
  it('become {name, description, input_schema}; a missing or typeless schema becomes an object schema', () => {
    const b = body({ tools: [tool('a', { type: 'object', properties: { room: { type: 'string' } }, required: ['room'] }), tool('b'), tool('c', { properties: { x: {} } })] });
    expect(b['tools']).toEqual([
      { name: 'a', description: 'd-a', input_schema: { type: 'object', properties: { room: { type: 'string' } }, required: ['room'] } },
      { name: 'b', description: 'd-b', input_schema: { type: 'object', properties: {} } },
      { name: 'c', description: 'd-c', input_schema: { type: 'object', properties: { x: {} } } },
    ]);
  });

  it('tool_choice: auto stays auto, none stays none, required and anything else become auto (forced use is a 400 on opus-5-5)', () => {
    const t = [tool('a')];
    expect(body({ tools: t, toolChoice: 'auto' })['tool_choice']).toEqual({ type: 'auto' });
    expect(body({ tools: t, toolChoice: 'none' })['tool_choice']).toEqual({ type: 'none' });
    expect(body({ tools: t, toolChoice: 'required' })['tool_choice']).toEqual({ type: 'auto' });
    expect(body({ tools: t })).not.toHaveProperty('tool_choice');
    expect(body({ toolChoice: 'auto' })).not.toHaveProperty('tool_choice'); // no tools, no tool_choice
  });
});

describe('tool turns', () => {
  const call = (id: string, name: string, args: string) => ({ id, type: 'function', function: { name, arguments: args } });
  const turn = [
    { role: 'user', content: 'price and view?' },
    { role: 'assistant', content: null, tool_calls: [call('toolu_1', 'price', '{"room":"Garden"}'), call('toolu_2', 'view', '{"room":"Garden"}')], extra_content: { google: { thought_signature: 'sig' } } },
    { role: 'tool', tool_call_id: 'toolu_1', name: 'price', content: '{"price":"120"}' },
    { role: 'tool', tool_call_id: 'toolu_2', name: 'view', content: '{"view":"garden"}' },
  ];

  it('assistant tool_calls become tool_use blocks with parsed input; all results of the turn share ONE user message', () => {
    expect(msgs({ messages: turn })).toEqual([
      { role: 'user', content: [{ type: 'text', text: 'price and view?' }] },
      { role: 'assistant', content: [
        { type: 'tool_use', id: 'toolu_1', name: 'price', input: { room: 'Garden' } },
        { type: 'tool_use', id: 'toolu_2', name: 'view', input: { room: 'Garden' } },
      ] },
      { role: 'user', content: [
        { type: 'tool_result', tool_use_id: 'toolu_1', content: '{"price":"120"}' },
        { type: 'tool_result', tool_use_id: 'toolu_2', content: '{"view":"garden"}' },
      ] },
    ]);
  });

  it('assistant text stays in front of its tool_use; unparseable or empty arguments become an empty input', () => {
    const m = msgs({ messages: [
      { role: 'user', content: 'x' },
      { role: 'assistant', content: 'Let me check.', tool_calls: [call('toolu_1', 'a', ''), call('toolu_2', 'b', '{not json'), call('toolu_3', 'c', '[1]')] },
    ] });
    expect(m[1]?.content).toEqual([
      { type: 'text', text: 'Let me check.' },
      { type: 'tool_use', id: 'toolu_1', name: 'a', input: {} },
      { type: 'tool_use', id: 'toolu_2', name: 'b', input: {} },
      { type: 'tool_use', id: 'toolu_3', name: 'c', input: {} },
    ]);
  });

  it('a user message right after tool results joins their message, results first', () => {
    const m = msgs({ messages: [...turn, { role: 'user', content: 'thanks' }] });
    expect(m).toHaveLength(3);
    expect(m[2]?.content.map((b) => b['type'])).toEqual(['tool_result', 'tool_result', 'text']);
  });

  it('ids Anthropic would reject are made safe the same way on both sides; an empty id is paired by order', () => {
    const m = msgs({ messages: [
      { role: 'user', content: 'x' },
      { role: 'assistant', content: null, tool_calls: [call('call.1/a b', 'a', '{}'), call('', 'b', '{}')] },
      { role: 'tool', tool_call_id: 'call.1/a b', content: 'ra' },
      { role: 'tool', tool_call_id: '', content: 'rb' },
    ] });
    const use = (m[1]?.content ?? []).map((b) => b['id']);
    const res = (m[2]?.content ?? []).map((b) => b['tool_use_id']);
    expect(use[0]).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(use[1]).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(res).toEqual(use);
  });

  it('a tool result with nothing to pair with is dropped, and an empty result keeps no content field', () => {
    expect(msgs({ messages: [{ role: 'user', content: 'x' }, { role: 'tool', content: 'orphan' }] })).toHaveLength(1);
    const m = msgs({ messages: [{ role: 'user', content: 'x' }, { role: 'assistant', content: null, tool_calls: [call('t1', 'a', '{}')] }, { role: 'tool', tool_call_id: 't1', content: '' }] });
    expect(m[2]?.content).toEqual([{ type: 'tool_result', tool_use_id: 't1' }]);
  });

  it('never forwards a Gemini signature field or any other unknown message field', () => {
    expect(JSON.stringify(body({ messages: turn }))).not.toContain('thought_signature');
  });
});

describe('the HTTP request', () => {
  it('POSTs to the Messages endpoint with the key only in x-api-key and the documented headers', async () => {
    const seen: { url: string; init: RequestInit }[] = [];
    const call = anthropicProvider('sk-ant-test-KEY', (url, init) => (seen.push({ url, init }), Promise.resolve(new Response(null, { status: 500 }))));
    await call(req(), new AbortController().signal);
    const c = seen[0];
    expect(c?.url).toBe('https://api.anthropic.com/v1/messages');
    expect(c?.init.method).toBe('POST');
    expect(c?.init.redirect).toBe('manual');
    expect(c?.init.headers).toEqual({
      'content-type': 'application/json', 'x-api-key': 'sk-ant-test-KEY',
      'anthropic-version': '2026-10-21', 'anthropic-beta': 'server-side-fallback-2026-07-01',
    });
    expect(String(c?.init.body)).not.toContain('sk-ant-test-KEY');
  });
});
