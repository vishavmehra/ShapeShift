// AC-22 (api-contracts.md §8.1): the request contract is a file, and it agrees with src/request.ts.
// The proxy has zero dependencies, so there is no Ajv here: a small checker below understands exactly the keywords the file uses,
// and a test fails if the file ever uses another one (then this checker is out of date, not the file).
import { describe, expect, it } from 'vitest';
import schemaText from '../schemas/chat-request.schema.json?raw';
import { SERVED_ALIASES } from '../src/config';
import { parseAliasMap } from '../src/alias';
import { parseChatBody } from '../src/request';

type Json = Record<string, unknown>;
const schema = JSON.parse(schemaText) as Json;

const ANNOTATIONS = new Set(['$schema', '$id', 'title', 'description', '$comment']);
const RULES = new Set(['type', 'const', 'enum', 'required', 'properties', 'items', 'minItems', 'additionalProperties']);
const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);

function keywordsUsed(node: unknown, into = new Set<string>()): Set<string> {
  if (!isObj(node)) return into;
  for (const [k, v] of Object.entries(node)) {
    if (k === 'properties' && isObj(v)) for (const sub of Object.values(v)) keywordsUsed(sub, into);
    else if (k === 'items') keywordsUsed(v, into);
    else into.add(k);
  }
  return into;
}

function valid(node: unknown, value: unknown): boolean {
  if (!isObj(node)) return true;
  if ('const' in node && value !== node['const']) return false;
  if (Array.isArray(node['enum']) && !node['enum'].includes(value)) return false;
  if (node['type'] === 'object' && !isObj(value)) return false;
  if (node['type'] === 'array' && !Array.isArray(value)) return false;
  if (typeof node['minItems'] === 'number' && Array.isArray(value) && value.length < node['minItems']) return false;
  if (isObj(value)) {
    for (const k of (node['required'] as string[] | undefined) ?? []) if (!(k in value)) return false;
    for (const [k, sub] of Object.entries((node['properties'] as Json | undefined) ?? {})) if (k in value && !valid(sub, value[k])) return false;
  }
  if (Array.isArray(value) && node['items'] !== undefined) return value.every((item) => valid(node['items'], item));
  return true;
}

const aliases = parseAliasMap(JSON.stringify({ 'ss-concierge': { provider: 'nebius', model: 'g', max_tokens: 600, temperature: 0.3 } }));
if (!aliases) throw new Error('test alias map');
const user = { role: 'user', content: 'hi' };
const good = { model: 'ss-concierge', stream: true, messages: [user] };

// [name, body]. The first group is accepted by the schema AND by parseChatBody; the second is refused by both.
const ACCEPTED: [string, unknown][] = [
  ['minimal', good],
  ['every role', { ...good, messages: ['system', 'user', 'assistant', 'tool'].map((role) => ({ role, content: 'x' })) }],
  ['tools and tool_choice auto', { ...good, tools: [{ type: 'function', function: { name: 'f' } }], tool_choice: 'auto' }],
  ['unknown message fields (an extra_content field)', { ...good, messages: [{ role: 'assistant', content: null, tool_calls: [], extra_content: { vendor: { note: 'S' } } }] }],
  ['ignored client fields', { ...good, max_tokens: 99999, temperature: 2, response_format: { type: 'json_object' }, stream_options: { include_usage: true }, user: 'u' }],
  ['a tool_choice that is dropped, not refused', { ...good, tool_choice: 'weird' }],
];
const REFUSED: [string, unknown][] = [
  ['no model', { stream: true, messages: [user] }],
  ['unserved alias ss-writer', { ...good, model: 'ss-writer' }],
  ['a provider model name', { ...good, model: 'Qwen/Qwen3-30B-A3B-Instruct-2507' }],
  ['no messages', { model: 'ss-concierge', stream: true }],
  ['empty messages', { ...good, messages: [] }],
  ['messages not a list', { ...good, messages: user }],
  ['a message that is not an object', { ...good, messages: ['hi'] }],
  ['a role that is not a string', { ...good, messages: [{ role: ['user'] }] }],
  ['an unknown role', { ...good, messages: [{ role: 'developer', content: 'x' }] }],
  ['no role', { ...good, messages: [{ content: 'x' }] }],
  ['stream missing', { model: 'ss-concierge', messages: [user] }],
  ['stream false', { ...good, stream: false }],
  ['stream the string true', { ...good, stream: 'true' }],
  ['tools not a list', { ...good, tools: { type: 'function' } }],
  ['a tool that is not an object', { ...good, tools: ['f'] }],
  ['a body that is not an object', [good]],
];

describe('proxy chat request schema (AC-22)', () => {
  it('is a JSON Schema 2020-12 file with a stable id, and uses only the keywords the checker knows', () => {
    expect(schema['$schema']).toBe('https://json-schema.org/draft/2020-12/schema');
    expect(schema['$id']).toBe('urn:shapeshift:schema:proxy-chat-request:1');
    const used = [...keywordsUsed(schema)].filter((k) => !ANNOTATIONS.has(k));
    expect(used.filter((k) => !RULES.has(k))).toEqual([]);
  });

  it('names the served alias the code serves, and no more', () => {
    expect(SERVED_ALIASES).toEqual(['ss-concierge']);
    expect((schema['properties'] as Json)['model']).toMatchObject({ const: SERVED_ALIASES[0] });
  });

  it('additionalProperties stays true: the alias decides max_tokens, temperature and response_format, a client field is ignored', () => {
    expect(schema['additionalProperties']).toBe(true);
  });

  it.each(ACCEPTED)('positive: %s is valid and parseChatBody accepts it', (_name, body) => {
    expect(valid(schema, body)).toBe(true);
    expect(parseChatBody(JSON.stringify(body), aliases).ok).toBe(true);
  });

  it.each(REFUSED)('negative: %s is invalid and parseChatBody refuses it', (_name, body) => {
    expect(valid(schema, body)).toBe(false);
    expect(parseChatBody(JSON.stringify(body), aliases).ok).toBe(false);
  });

  it('the checker itself can say no (a mutation: dropping `required` from the file would let a bodiless request through)', () => {
    const mutant = { ...schema, required: [] };
    expect(valid(mutant, { stream: true })).toBe(true);
    expect(valid(schema, { stream: true })).toBe(false);
  });
});
