// The contract schemas that had no file (api-contracts.md section 1; gaps T-219, T-250): derived, flowevent,
// models-lock, alias, cruse. The proxy request already has its file in packages/proxy/schemas. Each schema is
// compiled with Ajv in strict mode (the build's setting) and has positive cases, negative cases, and, where a
// hand-written validator exists, a check that the two agree. Nothing here is shipped to the browser, so there
// is no standalone validator to generate.
import { readFileSync } from 'node:fs';
import Ajv2020 from 'ajv/dist/2020';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { parseAliasMap } from '../../../proxy/src/alias';
import { componentsOf } from '../../src/cruse/read';
import { derive } from '../../src/derive/derive';
import { wellFormed } from '../../src/flow/event-shape';
import { PRESET_IDS } from '../../src/types';
import type { NeedsProfile } from '../../src/types';
import { profileArb } from '../derive/arbitraries';

type Json = Record<string, unknown>;
const readJson = (url: URL): unknown => JSON.parse(readFileSync(url, 'utf8')) as unknown;
const schemaOf = (name: string): object => readJson(new URL(`../../schemas/${name}.schema.json`, import.meta.url)) as object;
const compile = (name: string) => new Ajv2020({ strict: true, allErrors: true }).compile(schemaOf(name));
const clone = <T>(v: T): T => structuredClone(v);

describe('every contract schema compiles under Ajv strict mode', () => {
  it.each(['derived', 'flowevent', 'models-lock', 'alias', 'cruse'])('%s', (name) => {
    expect(() => compile(name)).not.toThrow();
  });
});

describe('derived.schema.json', () => {
  const valid = compile('derived');
  const profile = (preset?: (typeof PRESET_IDS)[number]): NeedsProfile => ({ v: 1, needs: {}, updated: '2027-01-02' as NeedsProfile['updated'], ...(preset ? { preset } : {}) });
  const good = derive(profile('large-simple'));

  it.each([undefined, ...PRESET_IDS])('derive() of preset %s validates, including the lean chunk limit as null', (preset) => {
    const d = derive(profile(preset));
    expect(valid(d), JSON.stringify(valid.errors)).toBe(true);
  });

  it('derive() of any well-formed profile validates (property)', () => {
    fc.assert(fc.property(profileArb, (p) => valid(derive(p))), { numRuns: 200 });
  });

  it.each([
    ['a wrong version', (d: Json) => ((d['v'] = 2), d)],
    ['a class that does not exist', (d: Json) => ((d['classId'] = 'C11'), d)],
    ['a chunking that does not exist', (d: Json) => (((d['structural'] as Json)['chunking'] = 'some'), d)],
    ['a missing token group', (d: Json) => (delete d['tokens'], d)],
    ['an unknown token', (d: Json) => (((d['tokens'] as Json)['colour'] = 'red'), d)],
    ['Infinity as a chunk limit (JSON has none, D-45)', (d: Json) => (((d['ability'] as Json)['chunkLimit'] = Infinity), d)],
    ['a chunk limit of zero', (d: Json) => (((d['ability'] as Json)['chunkLimit'] = 0), d)],
    ['an error rate above one', (d: Json) => (((d['ability'] as Json)['errorRate'] = 1.5), d)],
    ['a locale that is not a tag', (d: Json) => (((d['tokens'] as Json)['locale'] = 'English (India)'), d)],
    ['a direction that does not exist', (d: Json) => (((d['tokens'] as Json)['dir'] = 'auto'), d)],
  ])('refuses %s', (_name, mutate) => {
    expect(valid(mutate(clone(good) as unknown as Json))).toBe(false);
  });
});

describe('flowevent.schema.json', () => {
  const valid = compile('flowevent');
  const base = { id: 'e1', t: 10 };
  const EVENTS: readonly Json[] = [
    { ...base, type: 'StepEntered', stepId: 'dates', at: 5 },
    { ...base, type: 'FieldAnswered', field: 'nights', value: 2, via: 'touch' },
    { ...base, type: 'FieldAnswered', field: 'guestName', value: { $vault: 'guestName' }, via: 'keyboard' },
    { ...base, type: 'FieldAnswered', field: 'checkIn', value: '2027-03-14', via: 'voice' },
    { ...base, type: 'ActionRequested', action: 'book_room', idemKey: 'k-1' },
    { ...base, type: 'ReceiptReceived', flowEventId: 'e0', receipts: [{ action: 'book_room', status: 'succeeded', receiptId: 'r1', summary: { total: 120, ref: 'SB-4821' } }] },
    { ...base, type: 'AlternativeChosen', field: 'checkIn', value: '2027-03-20', via: 'touch' },
    { ...base, type: 'ConciergeProposed', stepId: 'dates', gen: 0 },
    { ...base, type: 'ModeChanged', preset: 'one-step' },
    { ...base, type: 'TurnAbandoned', gen: 2, reason: 'timeout' },
    { ...base, type: 'ReconcileResult', action: 'book_room', outcome: 'not_found' },
  ];

  it.each(EVENTS.map((e) => [`${e['type'] as string} ${JSON.stringify(e['value'] ?? '')}`, e] as const))('accepts %s, and the hand validator agrees', (_name, e) => {
    expect(valid(e), JSON.stringify(valid.errors)).toBe(true);
    expect(wellFormed(e)).toBe(true);
  });

  const JUNK: readonly unknown[] = [undefined, null, '', 7, -1, true, [], {}, 'x'.repeat(201)];
  const FIELDS: readonly string[] = ['id', 't', 'type', 'stepId', 'at', 'field', 'via', 'action', 'idemKey', 'flowEventId', 'receipts', 'gen', 'preset', 'reason', 'outcome'];

  it('the schema and event-shape.wellFormed give the same verdict when one field of a valid event is damaged (property)', () => {
    fc.assert(
      fc.property(fc.constantFrom(...EVENTS), fc.constantFrom(...FIELDS), fc.constantFrom(...JUNK), (event, field, junk) => {
        const e = clone(event);
        if (junk === undefined) delete e[field];
        else if (field in e) e[field] = junk;
        else return true; // the field is not part of this event type
        expect(valid(e) === wellFormed(e), `${String(e['type'])}.${field} = ${JSON.stringify(junk)}`).toBe(true);
        return true;
      }),
      { numRuns: 600 },
    );
  });

  it.each([
    ['an unknown type', { ...base, type: 'StepLeft', stepId: 'a' }],
    ['a negative time', { id: 'e1', t: -1, type: 'ActionRequested', action: 'a', idemKey: 'k' }],
    ['an empty id', { id: '', t: 1, type: 'ActionRequested', action: 'a', idemKey: 'k' }],
    ['a modality that does not exist', { ...base, type: 'FieldAnswered', field: 'n', value: 1, via: 'telepathy' }],
    ['a vault pointer as the answer of an alternative (a personal field is never answered by one)', { ...base, type: 'AlternativeChosen', field: 'guestName', value: { $vault: 'guestName' }, via: 'touch' }],
    ['an alternative with no field', { ...base, type: 'AlternativeChosen', value: '2027-03-20', via: 'touch' }],
    ['a vault pointer with more in it', { ...base, type: 'FieldAnswered', field: 'n', value: { $vault: 'guestName', plain: 'Asha' }, via: 'touch' }],
    ['a receipt status that does not exist', { ...base, type: 'ReceiptReceived', flowEventId: 'e0', receipts: [{ action: 'a', status: 'done', receiptId: 'r' }] }],
    ['no receipts', { ...base, type: 'ReceiptReceived', flowEventId: 'e0', receipts: [] }],
    ['a nested receipt summary', { ...base, type: 'ReceiptReceived', flowEventId: 'e0', receipts: [{ action: 'a', status: 'error', receiptId: 'r', summary: { guest: { name: 'Asha' } } }] }],
    ['a preset that does not exist', { ...base, type: 'ModeChanged', preset: 'lean' }],
    ['a fractional generation', { ...base, type: 'TurnAbandoned', gen: 1.5, reason: 'user' }],
    ['an outcome that does not exist', { ...base, type: 'ReconcileResult', action: 'a', outcome: 'maybe' }],
    ['a key of another event type', { ...base, type: 'ModeChanged', preset: 'one-step', stepId: 'dates' }],
  ])('refuses %s', (_name, e) => {
    expect(valid(e)).toBe(false);
  });

  it('is stricter than the hand validator on one point only: an unknown extra key (the reducer ignores it, the file does not allow it)', () => {
    const e = { ...base, type: 'ModeChanged', preset: 'one-step', colour: 'red' };
    expect([valid(e), wellFormed(e)]).toEqual([false, true]);
  });
});

describe('models-lock.schema.json', () => {
  const valid = compile('models-lock');
  const lock = readJson(new URL('../../../../tools/models.lock.json', import.meta.url)) as Json;

  it('accepts tools/models.lock.json as it is on disk', () => {
    expect(valid(lock), JSON.stringify(valid.errors)).toBe(true);
  });

  type Feature = { files: Json[]; requires: Json; sites: string[] } & Json;
  const head = (l: Json): Feature => (l['features'] as Record<string, Feature>)['head'] as Feature;
  it.each([
    ['a lock version that is not 1', (l: Json) => ((l['lockVersion'] = 2), l)],
    ['no features', (l: Json) => ((l['features'] = {}), l)],
    ['an unknown top-level key', (l: Json) => ((l['mirror'] = 'https://example.org'), l)],
    ['a hash of the wrong length', (l: Json) => ((head(l).files[0] as Json)['sha256'] = 'abc123', l)],
    ['a hash in capitals', (l: Json) => ((head(l).files[0] as Json)['sha256'] = String((head(l).files[0] as Json)['sha256']).toUpperCase(), l)],
    ['a download over http', (l: Json) => ((head(l).files[0] as Json)['url'] = 'http://example.org/model.task', l)],
    ['a path that climbs out of the folder', (l: Json) => ((head(l).files[0] as Json)['path'] = '../face_landmarker.task', l)],
    ['an absolute path', (l: Json) => ((head(l).files[0] as Json)['path'] = '/face_landmarker.task', l)],
    ['zero bytes', (l: Json) => ((head(l).files[0] as Json)['bytes'] = 0, l)],
    ['no licence', (l: Json) => (delete (head(l).files[0] as Json)['licence'], l)],
    ['a version range instead of a version', (l: Json) => (head(l).requires['@mediapipe/tasks-vision'] = '^1.5.0', l)],
    ['no files', (l: Json) => ((head(l).files = []), l)],
    ['no sites', (l: Json) => ((head(l).sites = []), l)],
    ['a site listed twice', (l: Json) => ((head(l).sites = ['hotel', 'hotel']), l)],
    ['an unknown key on a file', (l: Json) => ((head(l).files[0] as Json)['mirror'] = 'x', l)],
  ])('refuses %s', (_name, mutate) => {
    expect(valid(mutate(clone(lock)))).toBe(false);
  });
});

describe('alias.schema.json (specification only: the proxy validates by hand)', () => {
  const valid = compile('alias');
  const ENTRY = { provider: 'nebius', model: 'Qwen/Qwen3-30B-A3B-Instruct-2507', max_tokens: 512, temperature: 0.2 };
  const MAPS: ReadonlyArray<readonly [string, unknown]> = [
    ['one alias', { 'ss-concierge': ENTRY }],
    ['three aliases', { 'ss-concierge': ENTRY, 'ss-writer': { ...ENTRY, temperature: 0.7 }, 'ss-planner': { ...ENTRY, max_tokens: 64 } }],
    ['anthropic with no model (the proxy has a default)', { 'ss-concierge': { provider: 'anthropic', max_tokens: 2048, temperature: 0 } }],
    ['one fallback link', { 'ss-concierge': { ...ENTRY, fallback: { provider: 'nebius', model: 'm' } } }],
    ['a list of two fallbacks', { 'ss-concierge': { ...ENTRY, fallback: [{ provider: 'nebius', model: 'm' }, { provider: 'anthropic' }] } }],
    ['a response format', { 'ss-writer': { ...ENTRY, response_format: { type: 'json_object' } } }],
    ['an empty fallback list', { 'ss-concierge': { ...ENTRY, fallback: [] } }],
    ['workers-ai and nvidia', { 'ss-concierge': { ...ENTRY, provider: 'workers-ai', model: '@cf/m' }, 'ss-writer': { ...ENTRY, provider: 'nvidia', model: 'n' } }],
  ];
  const BAD: ReadonlyArray<readonly [string, unknown]> = [
    ['no alias at all', {}],
    ['an alias name that is not served', { 'ss-other': ENTRY }],
    ['a provider that is not real (mock is a test double)', { 'ss-concierge': { ...ENTRY, provider: 'mock' } }],
    ['a provider that does not exist', { 'ss-concierge': { ...ENTRY, provider: 'openai' } }],
    ['no model for a provider that needs one', { 'ss-concierge': { provider: 'nebius', max_tokens: 512, temperature: 0.2 } }],
    ['a provider that was removed (NEW-18), as the first choice', { 'ss-concierge': { ...ENTRY, provider: 'gemini', model: 'gemini-flash-lite-latest' } }],
    ['a provider that was removed (NEW-18), as a fallback', { 'ss-concierge': { ...ENTRY, fallback: { provider: 'gemini', model: 'm' } } }],
    ['an empty model', { 'ss-concierge': { ...ENTRY, model: '' } }],
    ['max_tokens below the range', { 'ss-concierge': { ...ENTRY, max_tokens: 63 } }],
    ['max_tokens above the range', { 'ss-concierge': { ...ENTRY, max_tokens: 2049 } }],
    ['max_tokens that is not whole', { 'ss-concierge': { ...ENTRY, max_tokens: 512.5 } }],
    ['temperature above 1', { 'ss-concierge': { ...ENTRY, temperature: 1.1 } }],
    ['temperature below 0', { 'ss-concierge': { ...ENTRY, temperature: -0.1 } }],
    ['no temperature', { 'ss-concierge': { provider: 'nebius', model: 'm', max_tokens: 512 } }],
    ['three fallbacks', { 'ss-concierge': { ...ENTRY, fallback: [{ provider: 'nebius', model: 'm' }, { provider: 'nvidia', model: 'm' }, { provider: 'anthropic' }] } }],
    ['a fallback with no model for a provider that needs one', { 'ss-concierge': { ...ENTRY, fallback: { provider: 'nebius' } } }],
    ['a response format that is text', { 'ss-concierge': { ...ENTRY, response_format: 'json' } }],
    ['an entry that is a list', { 'ss-concierge': [ENTRY] }],
  ];

  it.each(MAPS)('accepts %s, and the proxy parser agrees', (_name, map) => {
    expect(valid(map), JSON.stringify(valid.errors)).toBe(true);
    expect(parseAliasMap(JSON.stringify(map))).not.toBeNull();
  });

  it.each(BAD)('refuses %s, and the proxy parser agrees', (_name, map) => {
    expect(valid(map)).toBe(false);
    expect(parseAliasMap(JSON.stringify(map))).toBeNull();
  });
});

describe('cruse.schema.json (the subset the mapper reads)', () => {
  const valid = compile('cruse');
  const INFO = { kind: 'info', title: 'Room', fields: { Floor: 2, Bed: 'Queen' } };
  const GOOD: ReadonlyArray<readonly [string, unknown]> = [
    ['one bare component', INFO],
    ['a presentation with a version', { version: 1, components: [INFO, { kind: 'report', markdown: '# Hello' }] }],
    ['a presentation with no version', { components: [{ kind: 'confirm', confirmText: 'Book it?' }] }],
    ['a choice with options', { components: [{ kind: 'choice', id: 'pick.room', options: [{ title: 'Sea view', subtitle: '120', meta: 'quiet' }, { value: 'b' }] }] }],
    ['a component the peer does not want shown', { components: [{ kind: 'info', display: false, fields: {} }] }],
    ['a kind that is valid but not adapted', { components: [{ kind: 'table' }, { kind: 'chart' }, { kind: 'form' }, { kind: 'html' }, { kind: 'action' }] }],
    ['extra properties (peers are untrusted, the mapper decides what is shown)', { components: [{ ...INFO, style: 'x', onclick: 'alert(1)' }], extra: 1 }],
  ];
  const BAD: ReadonlyArray<readonly [string, unknown]> = [
    ['a version the mapper does not read', { version: 2, components: [INFO] }],
    ['components that are not a list', { components: INFO }],
    ['a component with no kind', { components: [{ title: 'x' }] }],
    ['a kind that is a number', { components: [{ kind: 1 }] }],
    ['a kind that is not in CRUSE', { components: [{ kind: 'script' }] }],
    ['options that are not a list', { components: [{ kind: 'choice', options: 'a' }] }],
    ['a component id with a space', { components: [{ kind: 'choice', id: 'a b', options: [] }] }],
    ['a display flag that is text', { components: [{ kind: 'info', display: 'no' }] }],
    ['a title that is an object', { components: [{ kind: 'info', title: { html: '<b>x</b>' } }] }],
    ['text', 'hello'],
    ['null', null],
  ];

  it.each(GOOD)('accepts %s, and the mapper finds its components', (_name, p) => {
    expect(valid(p), JSON.stringify(valid.errors)).toBe(true);
    expect(componentsOf(p)).toBeDefined();
  });

  it.each(BAD)('refuses %s', (_name, p) => {
    expect(valid(p)).toBe(false);
  });

  it('whatever the schema accepts, the mapper reads as a list of components (property)', () => {
    const arbText = fc.oneof(fc.string({ maxLength: 12 }), fc.integer());
    const arbComponent = fc.record(
      { kind: fc.constantFrom('info', 'report', 'choice', 'confirm', 'table', 'chart', 'form', 'html', 'action'), title: arbText, description: arbText, display: fc.boolean(), markdown: arbText },
      { requiredKeys: ['kind'] },
    );
    const arbPresentation = fc.oneof(arbComponent, fc.record({ version: fc.constantFrom(1, 2, 'x', undefined), components: fc.oneof(fc.array(arbComponent, { maxLength: 4 }), fc.constant('no')) }, { requiredKeys: ['components'] }));
    fc.assert(
      fc.property(arbPresentation, (generated) => {
        const p: unknown = JSON.parse(JSON.stringify(generated)); // a peer sends JSON: an undefined member is simply absent
        if (valid(p)) expect(componentsOf(p)).toBeDefined();
        return true;
      }),
      { numRuns: 300 },
    );
  });
});
