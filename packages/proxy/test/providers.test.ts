import { describe, expect, it } from 'vitest';
import { buildProviders } from '../src/providers';
import type { UpstreamReq } from '../src/types';
import { KEY, testConfig } from './helpers';

const REQ: UpstreamReq = {
  model: 'm-1', maxTokens: 600, temperature: 0.3,
  messages: [{ role: 'user', content: 'hi' }],
  tools: [{ type: 'function', function: { name: 'f' } }], toolChoice: 'auto',
};

function capture() {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchFn = (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return Promise.resolve(new Response('data: [DONE]\n\n'));
  };
  return { calls, fetchFn };
}

describe('real provider requests (stubbed fetch; live proof is in the U-10 runs)', () => {
  it('only providers with credentials exist', () => {
    const none = buildProviders(testConfig({ GEMINI_API_KEY: '', CF_AI_TOKEN: '', CF_ACCOUNT_ID: '' }));
    expect(Object.keys(none)).toEqual([]);
    const some = buildProviders(testConfig({ NEBIUS_API_KEY: 'n-key' }));
    expect(Object.keys(some).sort()).toEqual(['gemini', 'nebius', 'workers-ai']);
    expect(Object.keys(buildProviders(testConfig({ CF_ACCOUNT_ID: '' })))).toEqual(['gemini']); // workers-ai needs both
  });

  it('sends alias model and caps, streaming on, key only in Authorization', async () => {
    const { calls, fetchFn } = capture();
    const table = buildProviders(testConfig(), fetchFn);
    await table.gemini?.(REQ, new AbortController().signal);
    const c = calls[0];
    expect(c?.url).toBe('https://generativelanguage.googleapis.com/v1beta/openai/chat/completions');
    const headers = c?.init.headers as Record<string, string>;
    expect(headers['Authorization']).toBe(`Bearer ${KEY}`);
    expect(Object.keys(headers).sort()).toEqual(['Authorization', 'Content-Type']); // no Cookie, no Origin forwarded
    expect(c?.init.method).toBe('POST');
    const body = JSON.parse(String(c?.init.body)) as Record<string, unknown>;
    expect(body).toEqual({
      model: 'm-1', messages: REQ.messages, stream: true, stream_options: { include_usage: true }, max_tokens: 600, temperature: 0.3,
      tools: REQ.tools, tool_choice: 'auto',
    });
    expect(String(c?.init.body)).not.toContain(KEY);
  });

  it('omits tools when there are none and adds response_format only from the alias', async () => {
    const { calls, fetchFn } = capture();
    const table = buildProviders(testConfig(), fetchFn);
    const bare: UpstreamReq = { model: REQ.model, maxTokens: REQ.maxTokens, temperature: REQ.temperature, messages: REQ.messages };
    await table.gemini?.({ ...bare, responseFormat: { type: 'json_object' } }, new AbortController().signal);
    const body = JSON.parse(String(calls[0]?.init.body)) as Record<string, unknown>;
    expect(body).not.toHaveProperty('tools');
    expect(body).not.toHaveProperty('tool_choice');
    expect(body['response_format']).toEqual({ type: 'json_object' });
  });

  // U-10 runs (2026-12-21): Nebius and Gemini send no usage in a stream unless asked, so every real call logged tokens null.
  // Asked with stream_options.include_usage it adds a usage object to the frames, which the runtime (llm.js:200) and
  // UsageTap both accept. Only providers proven that way get the option: an unknown field can be a provider 400.
  it('asks Nebius and Gemini for usage (both proven live) and no other provider (not yet proven)', async () => {
    const { calls, fetchFn } = capture();
    const table = buildProviders(testConfig({ NEBIUS_API_KEY: 'n-key', NVIDIA_API_KEY: 'v-key' }), fetchFn);
    for (const id of ['nebius', 'gemini', 'workers-ai', 'nvidia'] as const) await table[id]?.(REQ, new AbortController().signal);
    const opts = calls.map((c) => (JSON.parse(String(c.init.body)) as Record<string, unknown>)['stream_options']);
    expect(opts).toEqual([{ include_usage: true }, { include_usage: true }, undefined, undefined]);
  });

  it('anthropic exists only with its key and speaks the Messages API, not chat completions (D-101)', async () => {
    expect(Object.keys(buildProviders(testConfig({ ANTHROPIC_API_KEY: '' }))).includes('anthropic')).toBe(false);
    const { calls, fetchFn } = capture();
    const table = buildProviders(testConfig({ ANTHROPIC_API_KEY: 'a-key' }), fetchFn);
    await table.anthropic?.(REQ, new AbortController().signal);
    expect(calls[0]?.url).toBe('https://api.anthropic.com/v1/messages');
  });

  it('builds each provider URL from its own credentials', async () => {
    const { calls, fetchFn } = capture();
    const table = buildProviders(testConfig({ NEBIUS_API_KEY: 'n', NVIDIA_API_KEY: 'v', CF_ACCOUNT_ID: 'acct/1' }), fetchFn);
    for (const id of ['workers-ai', 'nebius', 'nvidia'] as const) await table[id]?.(REQ, new AbortController().signal);
    expect(calls.map((c) => new URL(c.url).host)).toEqual(['api.cloudflare.com', 'api.studio.nebius.com', 'integrate.api.nvidia.com']);
    expect(calls[0]?.url).toContain('/accounts/acct%2F1/'); // account id is encoded, not trusted
    expect((calls[1]?.init.headers as Record<string, string>)['Authorization']).toBe('Bearer n');
  });

  it('mock mode exposes only the mock provider, even when keys are present', () => {
    const table = buildProviders(testConfig({ SS_MOCK_PROVIDER: 'true' }));
    expect(Object.keys(table)).toEqual(['mock']);
  });
});
