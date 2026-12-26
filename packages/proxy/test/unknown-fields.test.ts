// Unknown fields pass through untouched (formerly the provider-signature test, T-719/T-720; NEW-18 removed that provider).
// The runtime may add fields of its own to a message or a tool call (it replays what the provider streamed); an OpenAI-compatible
// provider must get them byte for byte, the stream chunk must come back unchanged, and Claude must never see them. The proxy keeps
// no cache of such fields. This is the regression test that needs no key: it pins the one thing the proxy must do, which is to
// touch nothing.
// VERIFY IN PROVIDER: that Nebius accepts a replayed history that still carries an unknown extra_content field after a failover
// mid-turn (OpenAI-compatible servers usually ignore unknown fields; not run live).
import { describe, expect, it } from 'vitest';
import { buildProviders } from '../src/providers';
import { handleChat } from '../src/handler';
import { chatRequest, rig, runtimeRead, sseResponse, frame } from './helpers';

const SIG = 'CiQB' + 'x'.repeat(220); // a long opaque value, like the one a provider once sent
const sha = async (s: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, '0')).join('');
const call = (id: string, sig?: string) => ({
  id, type: 'function', function: { name: 'get_room', arguments: '{}' },
  ...(sig ? { extra_content: { vendor: { vendor_note: sig } } } : {}),
});
// The history the runtime replays on the next step: the assistant's two parallel calls (only the first carries a signature), then results.
const history = [
  { role: 'user', content: 'what does the Garden room cost' },
  { role: 'assistant', content: null, tool_calls: [call('c1', SIG), call('c2')] },
  { role: 'tool', tool_call_id: 'c1', name: 'get_room', content: '{"price":"x"}' },
  { role: 'tool', tool_call_id: 'c2', name: 'get_room', content: '{"price":"y"}' },
];
const body = { model: 'ss-concierge', stream: true, messages: history, tools: [{ type: 'function', function: { name: 'get_room' } }], tool_choice: 'auto' };

const strip = (messages: unknown[]) => JSON.parse(JSON.stringify(messages, (k, v: unknown) => (k === 'extra_content' ? undefined : v))) as unknown[];

async function viaProxy(upstream: () => Response) {
  const sent: Record<string, unknown>[] = [];
  const fetchFn = (_url: string, init: RequestInit) => {
    sent.push(JSON.parse(String(init.body)) as Record<string, unknown>);
    return Promise.resolve(upstream());
  };
  const r = rig({});
  r.deps.providers = buildProviders(r.deps.cfg, fetchFn);
  const res = await handleChat(await chatRequest(r.clock, body), r.deps);
  return { res, text: await res.text(), sent };
}

describe('the replayed unknown field reaches the provider byte for byte', () => {
  it('the upstream messages equal the client messages: extra_content on the first call is there, the second call has none', async () => {
    const { sent } = await viaProxy(() => sseResponse([frame({ choices: [{ index: 0, delta: { content: 'ok' }, finish_reason: 'stop' }] }), 'data: [DONE]\n\n']));
    expect(sent[0]?.['messages']).toEqual(history);
    const calls = ((sent[0]?.['messages'] as { tool_calls?: { extra_content?: unknown }[] }[])[1]?.tool_calls) ?? [];
    expect(calls[0]?.extra_content).toEqual({ vendor: { vendor_note: SIG } });
    expect(calls[1]?.extra_content).toBeUndefined();
    expect(await sha(JSON.stringify(sent[0]?.['messages']))).toBe(await sha(JSON.stringify(history)));
  });

  it('negative control: a proxy that dropped extra_content would send different messages (what produced the provider 400 in U-10)', async () => {
    const { sent } = await viaProxy(() => sseResponse(['data: [DONE]\n\n']));
    expect(JSON.stringify(strip(history))).not.toBe(JSON.stringify(sent[0]?.['messages']));
  });
});

describe('an unknown field in the provider stream reaches the runtime unchanged', () => {
  it('the tool-call chunk keeps extra_content.vendor.vendor_note, and the hash sent equals the hash received', async () => {
    const chunk = { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: 'c9', type: 'function', function: { name: 'get_room', arguments: '{}' }, extra_content: { vendor: { vendor_note: SIG } } }] }, finish_reason: null }] };
    const { text } = await viaProxy(() => sseResponse([frame(chunk), 'data: [DONE]\n\n']));
    const got = text.split('\n').filter((l) => l.startsWith('data: {')).map((l) => JSON.parse(l.slice(6)) as typeof chunk);
    const received = (got[0]?.choices[0]?.delta.tool_calls[0] as { extra_content?: { vendor?: { vendor_note?: string } } } | undefined)?.extra_content?.vendor?.vendor_note;
    expect(received).toBe(SIG);
    expect(await sha(received ?? '')).toBe(await sha(SIG));
    expect(runtimeRead(text).toolCalls[0]?.id).toBe('c9'); // and the runtime's own reader still sees the call
  });
});

describe('Claude never receives it', () => {
  it('after a failover to Anthropic the Messages body has no vendor_note and no extra_content', async () => {
    const bodies: string[] = [];
    const fetchFn = (url: string, init: RequestInit) => {
      if (new URL(url).host === 'api.anthropic.com') bodies.push(String(init.body));
      return Promise.resolve(new Response('no', { status: 503 }));
    };
    const r = rig({}, { ANTHROPIC_API_KEY: 'a-key', SS_ALIAS_MAP: JSON.stringify({ 'ss-concierge': { provider: 'nebius', model: 'g', max_tokens: 600, temperature: 0.3, fallback: [{ provider: 'anthropic' }] } }) });
    r.deps.providers = buildProviders(r.deps.cfg, fetchFn);
    await handleChat(await chatRequest(r.clock, body), r.deps);
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).not.toContain('vendor_note');
    expect(bodies[0]).not.toContain('extra_content');
    expect(bodies[0]).not.toContain(SIG);
  });
});
