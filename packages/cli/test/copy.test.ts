// `shapeshift copy` (ss-writer): which keys are sent, what is accepted, what needs a person, and that nothing secret or
// unchecked is written. The model is a stub; the real client is checked with an injected fetch.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { CopyEntry, Glossary } from '../../core/src/types';
import { run } from '../src/cli';
import { httpClient } from '../src/copy-client';
import type { FetchFn } from '../src/copy-client';
import { parseReply, selectKeys, writeCopy } from '../src/copy-writer';
import type { WriterClient } from '../src/copy-writer';
import { captureIo, cleanTempSites, tempSite } from './helpers';

afterAll(cleanTempSites);

const GLOSSARY: Glossary = { version: 1, names: {}, locked: {} };
const entry = (text: string, extra: Partial<CopyEntry> = {}): CopyEntry => ({ text, ...extra });
const SOURCE = new Map<string, CopyEntry>([
  ['step.room.row', entry('\u27e6P1\u27e7, \u27e6N1\u27e7 a night', { params: ['name', 'price'] })],
  ['step.dates.title', entry('When do you arrive?')],
  ['step.dates.title.plain', entry('Your arrival day')],
  ['step.dates.title.run', entry('Your stay')],
  ['hold.confirm', entry('Hold for \u27e6N1\u27e7 minutes', { params: ['mins'] })],
  ['review.total', entry('Total \u27e6N1\u27e7', { params: ['total'], noModel: true })],
  ['reason.timeout', entry('The site did not answer')],
  ['input.voice.word.yes', entry('yes')],
  ['flow.book.title', entry('Book a room')],
]);

/** A stub model: answers each asked key with `answer(key, text)`. */
const stub = (answer: (key: string, text: string) => string | undefined): WriterClient & { calls: string[] } => {
  const calls: string[] = [];
  return {
    calls,
    async complete({ user }) {
      calls.push(user);
      const asked = JSON.parse(user.split('\n\n')[0] as string) as Record<string, string>;
      return JSON.stringify(Object.fromEntries(Object.entries(asked).flatMap(([k, t]) => { const a = answer(k, t); return a === undefined ? [] : [[k, a]]; })));
    },
  };
};

describe('selectKeys', () => {
  it('plain: a key with no .plain yet and no variant suffix; money, model-facing and voice keys are a person\u2019s', () => {
    const existing = new Set(SOURCE.keys());
    const picked = selectKeys('plain', SOURCE, existing);
    expect(picked.send).toEqual(['step.room.row', 'flow.book.title']);
    expect(picked.human).toEqual(['hold.confirm', 'review.total', 'reason.timeout', 'input.voice.word.yes']);
  });

  it('hindi: a key the Hindi table lacks', () => {
    const picked = selectKeys('hi', SOURCE, new Set(['flow.book.title', 'step.room.row']));
    expect(picked.send).toEqual(['step.dates.title', 'step.dates.title.plain', 'step.dates.title.run']);
  });
});

describe('parseReply', () => {
  it('takes JSON, with a code fence around it, and names what is wrong otherwise', () => {
    expect(parseReply('```json\n{"a":"x"}\n```', ['a']).ok).toBe(true);
    expect(parseReply('not json', ['a'])).toMatchObject({ ok: false, why: 'the reply was not valid JSON' });
    expect(parseReply('[1]', ['a'])).toMatchObject({ ok: false });
    expect(parseReply('{"a":"x","b":"y"}', ['a'])).toMatchObject({ ok: false });
    expect(parseReply('{"a":3}', ['a'])).toMatchObject({ ok: false });
  });
});

describe('writeCopy: only what passes the checks becomes a draft', () => {
  const run1 = (client: WriterClient, locale: 'plain' | 'hi' = 'plain', keys = ['step.room.row', 'flow.book.title']) => writeCopy({ locale, system: 'S', source: SOURCE, keys, glossary: GLOSSARY, client });

  it('accepts a rewording that keeps every token, as <key>.plain, and moves params with their tokens', async () => {
    const out = await run1(stub((k, t) => (k === 'step.room.row' ? '\u27e6N1\u27e7 a night for \u27e6P1\u27e7' : t)));
    expect(out.needsHuman).toEqual([]);
    expect(out.drafts['step.room.row.plain']).toEqual({ text: '\u27e6N1\u27e7 a night for \u27e6P1\u27e7', params: ['price', 'name'] });
    expect(out.drafts['flow.book.title.plain']).toEqual({ text: 'Book a room' });
  });

  it('a dropped token, a raw number and markup each send the key to a person and keep it out of the drafts', async () => {
    const out = await run1(stub((k) => (k === 'step.room.row' ? 'Costs a night' : 'Book 3 <b>rooms</b>')));
    expect(out.drafts).toEqual({});
    expect(out.needsHuman.map((n) => n.key).sort()).toEqual(['flow.book.title', 'step.room.row']);
    expect(out.needsHuman.find((n) => n.key === 'step.room.row')?.why).toContain('tokens');
    expect(out.needsHuman.find((n) => n.key === 'flow.book.title')?.why).toMatch(/raw|chars/);
  });

  it('retries once with the error when the reply is not usable; a second failure sends the keys to a person', async () => {
    let n = 0;
    const fixes: WriterClient = {
      async complete({ user }) {
        n += 1;
        return n === 1 ? 'sorry, here you go' : JSON.stringify(Object.fromEntries(Object.entries(JSON.parse(user.split('\n\n')[0] as string) as Record<string, string>)));
      },
    };
    const ok = await run1(fixes);
    expect(ok.requests).toBe(2);
    expect(Object.keys(ok.drafts)).toHaveLength(2);
    const never: WriterClient = { complete: async () => 'still not json' };
    const bad = await run1(never);
    expect(bad.requests).toBe(2);
    expect(bad.needsHuman).toHaveLength(2);
    expect(bad.drafts).toEqual({});
  });

  it('a key the reply left out needs a person; the others are kept', async () => {
    const out = await run1(stub((k, t) => (k === 'flow.book.title' ? undefined : t)));
    expect(Object.keys(out.drafts)).toEqual(['step.room.row.plain']);
    expect(out.needsHuman.map((n) => n.key)).toEqual(['flow.book.title']);
  });

  it('plain English warns on a long sentence and a banned word, and still drafts', async () => {
    const long = 'You can simply book a room here now because it is very nice and we think that you will like it';
    const out = await run1(stub((k, t) => (k === 'flow.book.title' ? long : t)));
    expect(out.drafts['flow.book.title.plain']?.text).toBe(long);
    expect(out.warnings.map((w) => w.why).join(' ')).toMatch(/over 15 words/);
    expect(out.warnings.map((w) => w.why).join(' ')).toMatch(/banned word: simply/);
  });

  it('hindi keeps the key and re-orders params with the tokens; only 10 keys go in a request', async () => {
    const many = new Map(Array.from({ length: 25 }, (_, i) => [`k${i}`, entry(`Text ${'\u27e6N1\u27e7'}`, { params: ['n'] })] as const));
    const client = stub((_k, t) => t.replace('Text', '\u0915\u092e\u0930\u093e'));
    const out = await writeCopy({ locale: 'hi', system: 'S', source: many, keys: [...many.keys()], glossary: GLOSSARY, client });
    expect(out.requests).toBe(3);
    expect(Object.keys(out.drafts)).toHaveLength(25);
    expect(out.drafts['k0']?.params).toEqual(['n']);
    expect(Object.keys(out.drafts)[0]).toBe('k0');
  });
});

describe('the copy command', () => {
  it('--dry-run names the keys and sends nothing; no key in the environment is a setup error that names only the variables', async () => {
    const dir = tempSite();
    const io = captureIo();
    const never: WriterClient = { complete: async () => { throw new Error('a dry run must not call the model'); } };
    expect(await run(['copy', dir, '--locale', 'hi', '--dry-run'], {}, io, process.cwd(), { writer: never })).toBe(0);
    expect(io.outText()).toContain('nothing was sent');
    expect(io.outText()).toMatch(/would send /);
    const none = captureIo();
    expect(await run(['copy', dir, '--locale', 'hi'], {}, none, process.cwd())).toBe(1);
    expect(none.errText()).toContain('NEBIUS_API_KEY or ANTHROPIC_API_KEY');
    expect(existsSync(join(dir, 'copy', 'hi.draft.json'))).toBe(false);
  });

  it('writes a draft beside the tables (never into them) with reviewedBy pending, and tells the owner a person must read it', async () => {
    const dir = tempSite();
    const before = readFileSync(join(dir, 'copy', 'en.json'), 'utf8');
    const io = captureIo();
    const writer = stub((_k, t) => t);
    expect(await run(['copy', dir, '--locale', 'plain'], {}, io, process.cwd(), { writer })).toBe(0);
    const draft = JSON.parse(readFileSync(join(dir, 'copy', 'plain.draft.json'), 'utf8')) as Record<string, { text: string }>;
    expect(draft['meta']).toMatchObject({ version: 1, reviewedBy: 'pending' });
    expect(Object.keys(draft).filter((k) => k !== 'meta').every((k) => k.endsWith('.plain'))).toBe(true);
    expect(readFileSync(join(dir, 'copy', 'en.json'), 'utf8')).toBe(before);
    expect(io.outText()).toContain('needs a person to read it');
    // the request carries source copy only
    for (const call of writer.calls) expect(call).not.toMatch(/SS_SIGNING_KEY|NEBIUS|ANTHROPIC|Bearer/);
  });

  it('a bad or missing locale is a usage error', async () => {
    expect(await run(['copy', tempSite()], {}, captureIo(), process.cwd())).toBe(1);
    expect(await run(['copy', tempSite(), '--locale', 'fr'], {}, captureIo(), process.cwd())).toBe(1);
  });
});

describe('the real client (injected fetch)', () => {
  const ok = (content: string): Response => new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });

  it('sends the key only in the Authorization header, with the alias caps from models.md, and returns the reply text', async () => {
    const seen: { url: string; init: RequestInit }[] = [];
    const fetchFn: FetchFn = async (url, init) => {
      seen.push({ url, init });
      return ok('{"a":"b"}');
    };
    const client = httpClient({ NEBIUS_API_KEY: 'k-secret-value' }, fetchFn);
    expect(await client.complete({ system: 'S', user: 'U' })).toBe('{"a":"b"}');
    const body = JSON.parse(seen[0]?.init.body as string) as { max_tokens: number; temperature: number; messages: { role: string }[] };
    expect(seen[0]?.url).toContain('nebius');
    expect(body).toMatchObject({ max_tokens: 800, temperature: 0.2 });
    expect(seen[0]?.init.body as string).not.toContain('k-secret-value');
    expect((seen[0]?.init.headers as Record<string, string>)['Authorization']).toBe('Bearer k-secret-value');
    expect(seen[0]?.init.redirect).toBe('error');
  });

  it('Anthropic is asked in its own shape: key in x-api-key only, no sampling fields, the token floor, and the text blocks of the reply', async () => {
    const seen: { url: string; init: RequestInit }[] = [];
    const reply = new Response(JSON.stringify({ content: [{ type: 'thinking', thinking: 'x' }, { type: 'text', text: '{"a"' }, { type: 'text', text: ':"b"}' }] }), { status: 200 });
    const client = httpClient({ ANTHROPIC_API_KEY: 'a-secret-value' }, async (url, init) => {
      seen.push({ url, init });
      return reply;
    });
    expect(await client.complete({ system: 'S', user: 'U' })).toBe('{"a":"b"}');
    const sent = seen[0];
    const body = JSON.parse(sent?.init.body as string) as Record<string, unknown>;
    expect(sent?.url).toBe('https://api.anthropic.com/v1/messages');
    expect(body).toMatchObject({ model: 'claude-sonnet-5-5', max_tokens: 2048, system: 'S', messages: [{ role: 'user', content: 'U' }] });
    expect(body).not.toHaveProperty('temperature');
    expect(sent?.init.body as string).not.toContain('a-secret-value');
    const headers = sent?.init.headers as Record<string, string>;
    expect(headers['x-api-key']).toBe('a-secret-value');
    expect(headers).not.toHaveProperty('Authorization');
    expect(sent?.init.redirect).toBe('error');
  });

  it('hands over to the next provider on a failure, and a total failure names providers and statuses but never a key or a body', async () => {
    const urls: string[] = [];
    const fetchFn: FetchFn = async (url) => {
      urls.push(url);
      return url.includes('nebius') ? new Response('{"error":"quota k-secret-value"}', { status: 429 }) : new Response(JSON.stringify({ content: [{ type: 'text', text: '{"a":"b"}' }] }), { status: 200 });
    };
    const both = httpClient({ NEBIUS_API_KEY: 'k-secret-value', ANTHROPIC_API_KEY: 'a-secret-value' }, fetchFn);
    expect(await both.complete({ system: 'S', user: 'U' })).toBe('{"a":"b"}');
    expect(urls).toEqual([expect.stringContaining('nebius'), expect.stringContaining('anthropic')]);
    const down = httpClient({ NEBIUS_API_KEY: 'k-secret-value' }, async () => new Response('{"error":"k-secret-value"}', { status: 500 }));
    const err = await down.complete({ system: 'S', user: 'U' }).catch((e: Error) => e.message);
    expect(err).toBe('provider nebius failed (500)');
    const last = httpClient({ NEBIUS_API_KEY: 'k-secret-value', ANTHROPIC_API_KEY: 'a-secret-value' }, async () => new Response('{"error":"a-secret-value"}', { status: 529 }));
    expect(await last.complete({ system: 'S', user: 'U' }).catch((e: Error) => e.message)).toBe('provider anthropic failed (529)');
    expect(() => httpClient({}, fetch)).toThrow(/NEBIUS_API_KEY or ANTHROPIC_API_KEY/);
  });
});
