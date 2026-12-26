// T-717 (technical-doc §8): canned mock answers from packages/proxy/mocks/, keyed by the hash of the prompt.
import { describe, expect, it } from 'vitest';
import shipped from '../mocks/ss-concierge.json?raw';
import { parseConfig } from '../src/config-parse';
import { CANNED_MAX_ANSWERS, CANNED_MAX_BYTES, CANNED_TEXT_MAX_CHARS, PROMPT_HASH_CHARS, cannedAnswer, normalisePrompt, parseCanned, promptHash } from '../src/providers/mock-canned';
import { buildProviders } from '../src/providers';
import { makeMockProvider } from '../src/providers/mock';
import type { UpstreamReq } from '../src/types';
import { runtimeRead, testConfig, testEnv } from './helpers';

const file = (answers: unknown[], over: Record<string, unknown> = {}) => JSON.stringify({ v: 1, alias: 'ss-concierge', answers, ...over });
const req = (text: string, tools?: unknown[]): UpstreamReq => ({
  model: 'mock', maxTokens: 600, temperature: 0.3, messages: [{ role: 'user', content: text }], ...(tools ? { tools } : {}),
});
const tool = { type: 'function', function: { name: 'get_rooms', parameters: { properties: { request: {} } } } };
const ask = async (raw: string | null, r: UpstreamReq) => runtimeRead(await (await makeMockProvider(raw)(r, new AbortController().signal)).text());

describe('promptHash', () => {
  it('is 16 lower-case hex characters, stable, and blind to case and spacing only', async () => {
    const h = await promptHash('What time is check-in?');
    expect(h).toMatch(new RegExp(`^[0-9a-f]{${PROMPT_HASH_CHARS}}$`));
    expect(await promptHash('  what TIME   is\tcheck-in? \n')).toBe(h);
    expect(await promptHash('What time is check-out?')).not.toBe(h);
    expect(normalisePrompt('  A\n B  ')).toBe('a b');
  });
});

describe('parseCanned: positive and negative', () => {
  it('the shipped file is valid, has answers, and carries no numbers (a sample must never read as a real price or time)', async () => {
    const set = await parseCanned(shipped);
    expect(set).not.toBeNull();
    expect(set?.alias).toBe('ss-concierge');
    expect(set?.byHash.size).toBeGreaterThanOrEqual(3);
    const texts = [...(set?.byHash.values() ?? [])].filter((t) => t !== 'ok');
    for (const t of texts) {
      expect(t).toMatch(/^\(canned mock\) /);
      expect(t).not.toMatch(/\d/);
    }
    expect(shipped.length).toBeLessThan(CANNED_MAX_BYTES);
  });

  it('accepts a hash instead of a prompt, and a prompt hashes to the same key', async () => {
    const hash = await promptHash('hello there');
    const a = await parseCanned(file([{ prompt: 'Hello  There', text: 'x' }]));
    const b = await parseCanned(file([{ hash, text: 'x' }]));
    expect([...(a?.byHash.keys() ?? [])]).toEqual([hash]);
    expect([...(b?.byHash.keys() ?? [])]).toEqual([hash]);
  });

  it('refuses everything malformed (null, never a throw)', async () => {
    const hash = await promptHash('q');
    const bad: string[] = [
      '', 'not json', '[]', '"x"', 'null',
      file([], { v: 2 }), file([], { alias: 'ss-writer' }), file([], { alias: 'nope' }),
      JSON.stringify({ v: 1, alias: 'ss-concierge' }), // no answers
      file({ prompt: 'q', text: 'x' } as unknown as unknown[]), // not a list
      file([{ text: 'x' }]), // neither prompt nor hash
      file([{ prompt: 'q', hash, text: 'x' }]), // both
      file([{ prompt: 'q' }]), file([{ prompt: 'q', text: '' }]), file([{ prompt: 'q', text: 5 }]),
      file([{ prompt: '   ', text: 'x' }]),
      file([{ hash: 'ABCDEF0123456789', text: 'x' }]), file([{ hash: 'abc', text: 'x' }]), file([{ hash: 'g'.repeat(PROMPT_HASH_CHARS), text: 'x' }]),
      file([{ prompt: 'q', text: 'a' }, { prompt: ' Q ', text: 'b' }]), // two prompts, one key
      file([{ prompt: 'q', text: 'x'.repeat(CANNED_TEXT_MAX_CHARS + 1) }]),
      file(Array.from({ length: CANNED_MAX_ANSWERS + 1 }, (_, i) => ({ prompt: `p${i}`, text: 'x' }))),
      file([{ prompt: 'q', text: 'x'.repeat(CANNED_MAX_BYTES) }]),
    ];
    for (const raw of bad) expect(await parseCanned(raw), raw.slice(0, 60)).toBeNull();
    expect(await parseCanned(file([{ prompt: 'q', text: 'x'.repeat(CANNED_TEXT_MAX_CHARS) }]))).not.toBeNull(); // the bound itself is fine
  });

  it('cannedAnswer finds by the normalised last user message', async () => {
    const set = await parseCanned(file([{ prompt: 'Ping', text: 'pong' }]));
    expect(set && (await cannedAnswer(set, ' PING '))).toBe('pong');
    expect(set && (await cannedAnswer(set, 'pong'))).toBeNull();
  });
});

describe('the mock provider with canned answers', () => {
  const raw = file([{ prompt: 'What is the colour of the sky?', text: 'Blue, in this sample.' }]);

  it('a hit answers with the canned text and calls no tool, even when tools are offered', async () => {
    const v = await ask(raw, req('what is the COLOUR of the sky?', [tool]));
    expect(v.content).toBe('Blue, in this sample.');
    expect(v.toolCalls).toEqual([]);
    expect(v.finishReason).toBe('stop');
    expect(v.done).toBe(true);
    expect(v.usage).toMatchObject({ prompt_tokens: expect.any(Number) as number, completion_tokens: expect.any(Number) as number });
  });

  it('a miss behaves exactly as the plain mock: the first tool is called', async () => {
    const plain = await ask(null, req('something else', [tool]));
    const miss = await ask(raw, req('something else', [tool]));
    expect(miss).toEqual(plain);
    expect(miss.toolCalls.map((t) => t.name)).toEqual(['get_rooms']);
  });

  it('a file that does not parse is ignored: plain mock behaviour, no error', async () => {
    const plain = await ask(null, req('What is the colour of the sky?', [tool]));
    expect(await ask('{broken', req('What is the colour of the sky?', [tool]))).toEqual(plain);
  });

  it('only the last user message counts, so a tool-result turn after a miss is not answered from the table', async () => {
    const turn: UpstreamReq = {
      ...req('x'),
      messages: [{ role: 'user', content: 'something else' }, { role: 'assistant', content: null }, { role: 'tool', name: 'get_rooms', content: 'rooms json' }],
      tools: [tool],
    };
    const v = await ask(raw, turn);
    expect(v.content).toContain('(mock summary)');
  });
});

describe('SS_MOCK_CANNED in the configuration', () => {
  const canned = file([{ prompt: 'q', text: 'x' }]);
  const cfg = (o: Record<string, string>) => parseConfig(testEnv({ SS_MOCK_PROVIDER: 'true', ...o }));

  it('is carried to the mock provider in local mock mode, and absent otherwise', () => {
    const r = cfg({ SS_MOCK_CANNED: canned });
    expect(r.ok && r.cfg.mockCanned).toBe(canned);
    const none = cfg({});
    expect(none.ok && none.cfg.mockCanned).toBeNull();
    const empty = cfg({ SS_MOCK_CANNED: '' });
    expect(empty.ok && empty.cfg.mockCanned).toBeNull();
  });

  it('negative: refused without the mock, outside local, and over the size limit', () => {
    const names = (r: ReturnType<typeof parseConfig>) => (r.ok ? [] : r.missing);
    expect(names(parseConfig(testEnv({ SS_MOCK_CANNED: canned })))).toContain('SS_MOCK_CANNED'); // local, but no mock
    expect(names(parseConfig(testEnv({ SS_ENV: 'production', SS_SITE_ORIGINS: 'https://a.test', SS_MOCK_CANNED: canned })))).toContain('SS_MOCK_CANNED');
    expect(names(cfg({ SS_MOCK_CANNED: 'x'.repeat(CANNED_MAX_BYTES + 1) }))).toContain('SS_MOCK_CANNED');
  });

  it('buildProviders hands it to the mock and still exposes only the mock', async () => {
    const r = cfg({ SS_MOCK_CANNED: file([{ prompt: 'hi', text: 'canned hi' }]) });
    if (!r.ok) throw new Error('expected ok');
    const table = buildProviders(r.cfg);
    expect(Object.keys(table)).toEqual(['mock']);
    const body = await (await table.mock?.(req('hi'), new AbortController().signal))?.text();
    expect(runtimeRead(body ?? '').content).toBe('canned hi');
    expect(testConfig({ SS_MOCK_PROVIDER: 'true' }).mockCanned).toBeNull();
  });
});
