// sites/<site>/shapeshift-spec.json (D-69): the copy a FlowStep and its action schemas cannot give.
import Ajv2020 from 'ajv/dist/2020';
import standaloneCode from 'ajv/dist/standalone';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import schema from '../../schemas/site-spec.schema.json';
import { loadSiteSpec } from '../../src/flow/site-spec';
import type { SiteSpec, SpecValidator } from '../../src/flow/site-spec';
import { SITE_SPEC_CONTRACT, migrate } from '../../src/migrate';
import type { CopyKey } from '../../src/types';
import { hasCopy } from './copy-tables';
import { hotelActions, hotelGraph } from './hotel';

const term = (t: string, leaf: string, kind?: string) => ({ term: `test.term.${t}`, value: `$data.get_quote.${leaf}`, ...(kind ? { kind } : {}) });
const FULL = {
  version: 1,
  labels: { guestName: 'step.name.title', guestEmail: 'step.email.title' },
  hints: { checkIn: 'step.dates.hint' },
  submit: { guests: 'step.search.button', room_details: 'action.hold.label', review: 'test.book' },
  cancel: { review: 'test.cancel' },
  titleParams: { choose_room: { N1: '$data.search_rooms.count' }, room_details: { P1: '$data.get_room_details.name' } },
  choices: { room: { lines: ['step.room.card.price'], more: 'step.room.more', n: 4 } },
  review: {
    review: [
      { id: 'stay', step: 'dates', change: 'test.change.stay', lines: [term('room', 'room'), term('checkIn', 'checkIn'), term('nights', 'nights'), term('guests', 'guests')] },
      { id: 'price', step: 'choose_room', change: 'test.change.price', lines: [term('roomCost', 'roomCost', 'price'), term('cleaningFee', 'cleaningFee', 'price'), term('total', 'total', 'total')] },
      { id: 'policy', lines: [term('cancellation', 'cancellationTerm')] },
    ],
  },
  info: {
    room_details: {
      blocks: [
        { text: '$data.get_room_details.breakfast' },
        { text: 'test.floor', params: { N1: '$data.get_room_details.floor' } },
        { text: '$data.get_room_details.stepFree' },
        { text: '$data.get_room_details.shower' },
        { text: '$data.get_room_details.cancellationTerm' },
        { text: 'test.fee', params: { N1: '$data.get_room_details.cleaningFee' } },
      ],
      details: { text: 'step.details.moreCount', fields: ['get_room_details.accessibility'] },
    },
    result: { blocks: [{ text: 'result.ref', params: { P1: '$data.book_room.bookingId' } }, { text: 'test.total', params: { N1: '$data.book_room.total' } }, { text: '$data.book_room.status' }] },
  },
};
// Keys the hotel copy tables do not have yet (the hotel spec will bring its own).
const TEST_KEYS = new Set(['test.book', 'test.cancel', 'test.floor', 'test.fee', 'test.total', 'test.change.stay', 'test.change.price', ...['room', 'checkIn', 'nights', 'guests', 'roomCost', 'cleaningFee', 'total', 'cancellation'].map((t) => `test.term.${t}`)]);
const hasKey = (k: CopyKey): boolean => hasCopy(k) || TEST_KEYS.has(k);
const ctx = () => ({ graph: hotelGraph(), actions: hotelActions, hasCopy: hasKey });
const errorsOf = (input: unknown, c = ctx()): string => {
  const r = loadSiteSpec(input, c);
  return r.ok ? '' : r.errors.map((e) => e.detail).join('; ');
};
const clone = (): Record<string, unknown> => structuredClone(FULL);

describe('loadSiteSpec: shape', () => {
  it('loads the whole example and returns it as it was written', () => {
    const r = loadSiteSpec(FULL);
    expect(r).toEqual({ ok: true, spec: FULL });
  });

  it('a spec may be empty: only the version is required', () => {
    expect(loadSiteSpec({ version: 1 })).toEqual({ ok: true, spec: { version: 1 } });
  });

  it('is versioned like every contract (migrate): older versions have no chain yet, a newer one is refused', () => {
    expect(SITE_SPEC_CONTRACT).toMatchObject({ name: 'SiteSpec', field: 'version', current: 1 });
    expect(migrate(SITE_SPEC_CONTRACT, { version: 1 })).toMatchObject({ ok: true, from: 1, to: 1 });
    const future = loadSiteSpec({ ...FULL, version: 2 });
    expect(future.ok).toBe(false);
    if (!future.ok) expect(future.errors[0]?.detail).toMatch(/newer/);
    expect(loadSiteSpec({}).ok).toBe(false);
    expect(loadSiteSpec(null).ok).toBe(false);
    expect(loadSiteSpec([]).ok).toBe(false);
  });

  const parse = (s: string): unknown => JSON.parse(s);
  it.each([
    ['an unknown top-level key', { ...FULL, extra: 1 }],
    ['a label that is not a copy key', { ...FULL, labels: { a: 'Bad Key' } }],
    ['a label for __proto__ (JSON.parse makes it an own key)', parse('{"version":1,"labels":{"__proto__":"x.y"}}')],
    ['a label for constructor', { ...FULL, labels: { constructor: 'x.y' } }],
    ['a hint with a number', { ...FULL, hints: { checkIn: 5 } }],
    ['a submit for an id with a space', { ...FULL, submit: { 'a b': 'x.y' } }],
    ['n of 0', { ...FULL, choices: { room: { n: 0 } } }],
    ['n of 65', { ...FULL, choices: { room: { n: 65 } } }],
    ['n of 1.5', { ...FULL, choices: { room: { n: 1.5 } } }],
    ['an unknown key in a choice', { ...FULL, choices: { room: { n: 3, colour: 'red' } } }],
    ['a row that is not a key', { ...FULL, choices: { room: { row: ['step.room.row'] } } }],
    ['lines that is not a list', { ...FULL, choices: { room: { lines: 'step.room.card.price' } } }],
    ['nine lines', { ...FULL, choices: { room: { lines: Array.from({ length: 9 }, (_, i) => `x.l${i}`) } } }],
    ['a token that is not N, D, P or T', { ...FULL, titleParams: { choose_room: { X1: '$data.a.b' } } }],
    ['a binding that is not $data', { ...FULL, titleParams: { choose_room: { N1: '$item.name' } } }],
    ['a binding with no $', { ...FULL, titleParams: { choose_room: { N1: 'data.a.b' } } }],
    ['a binding with no path', { ...FULL, titleParams: { choose_room: { N1: '$data' } } }],
    ['a review with no groups', { ...FULL, review: { review: [] } }],
    ['a group with no lines key', { ...FULL, review: { review: [{ id: 'a' }] } }],
    ['a group with no lines', { ...FULL, review: { review: [{ id: 'a', lines: [] }] } }],
    ['an unknown key in a group', { ...FULL, review: { review: [{ id: 'a', lines: [term('room', 'room')], colour: 'red' }] } }],
    ['a line kind that is not text, price or total', { ...FULL, review: { review: [{ id: 'a', lines: [term('room', 'room', 'tax')] }] } }],
    ['a line value that is neither a key nor a data path', { ...FULL, review: { review: [{ id: 'a', lines: [{ term: 'test.term.room', value: '$item.x' }] }] } }],
    ['an info with no blocks', { ...FULL, info: { result: { blocks: [] } } }],
    ['a block with an unknown key', { ...FULL, info: { result: { blocks: [{ text: 'result.ref', colour: 1 }] } } }],
    ['a details path with a space', { ...FULL, info: { result: { blocks: [{ text: 'result.ref' }], details: { text: 'step.details.moreCount', fields: ['a b'] } } } }],
    ['a cancel label that is not a key', { ...FULL, cancel: { review: 'Cancel it' } }],
  ])('rejects %s', (_name, input) => {
    expect(loadSiteSpec(input).ok).toBe(false);
  });

  it('every error is a VALIDATION error from flow.site-spec and names a place, never a value', () => {
    const r = loadSiteSpec({ ...FULL, hints: { checkIn: 'SECRET VALUE 5' } });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    for (const e of r.errors) expect(e).toMatchObject({ code: 'VALIDATION', at: 'flow.site-spec' });
    expect(JSON.stringify(r.errors)).not.toContain('SECRET');
  });

  it('does not touch its input, and accepts a frozen one', () => {
    const before = clone();
    const frozen = Object.freeze(structuredClone(FULL));
    expect(loadSiteSpec(frozen).ok).toBe(true);
    loadSiteSpec(before);
    expect(before).toEqual(FULL);
  });
});

describe('loadSiteSpec: against the flow, the contracts and the copy tables', () => {
  it('the whole example is complete for every form step of the hotel flow', () => {
    expect(errorsOf(FULL)).toBe('');
  });

  it.each([
    ['a label for a field no step has', { ...FULL, labels: { ...(FULL.labels as object), nope: 'step.name.title' } }, /label for nope: no such field/],
    ['a hint for a field no step has', { ...FULL, hints: { nope: 'step.dates.hint' } }, /hint for nope: no such field/],
    ['a submit label for a step that has no screen', { ...FULL, submit: { search: 'step.search.button' } }, /submit for search: step has no screen/],
    ['a submit label for a step that is not there', { ...FULL, submit: { zzz: 'step.search.button' } }, /submit for zzz: step has no screen/],
    ['title params for a step with no screen', { ...FULL, titleParams: { commit: { N1: '$data.search_rooms.count' } } }, /titleParams for commit: step has no screen/],
    ['title params that read an action nobody has', { ...FULL, titleParams: { choose_room: { N1: '$data.nosuch.count' } } }, /titleParams for choose_room: N1 reads nosuch, which is not an action/],
    ['choices for a field that is not a choice', { ...FULL, choices: { ...(FULL.choices as object), checkIn: { n: 3 } } }, /choices for checkIn: not a choose field/],
    ['a copy key that is in no table', { ...FULL, hints: { checkIn: 'step.dates.nope' } }, /step\.dates\.nope is not in the copy table/],
    ['a review that is not a review step', { ...FULL, review: { ...FULL.review, dates: [{ id: 'a', lines: [term('room', 'room')] }] } }, /review for dates: not a review step/],
    ['a group whose step has no form', { ...FULL, review: { review: [{ id: 'a', step: 'search', change: 'test.change.stay', lines: [term('room', 'room')] }] } }, /group a: step search is not a collect or choose step/],
    ['info for a step with no text', { ...FULL, info: { ...FULL.info, commit: { blocks: [{ text: 'result.title' }] } } }, /info for commit: not an info or result step/],
    ['a block that reads an action nobody has', { ...FULL, info: { ...FULL.info, result: { blocks: [{ text: 'result.ref', params: { P1: '$data.nosuch.id' } }] } } }, /info for result: P1 reads nosuch, which is not an action/],
    ['a cancel label for a step that is not there', { ...FULL, cancel: { zzz: 'test.cancel' } }, /cancel for zzz: no such step/],
    ['a line key that is in no table', { ...FULL, choices: { room: { lines: ['step.room.nope'], n: 4 } } }, /step\.room\.nope is not in the copy table/],
    ['a row key that is in no table', { ...FULL, choices: { room: { row: 'step.room.nope', n: 4 } } }, /step\.room\.nope is not in the copy table/],
  ])('rejects %s', (_name, input, why) => {
    expect(errorsOf(input)).toMatch(why);
  });

  it('a spec that leaves a form step unbuildable says so, through the adapter', () => {
    const noChoices = clone();
    delete noChoices['choices'];
    expect(errorsOf(noChoices)).toMatch(/choose_room: choice room needs n/);
    const noLabels = clone();
    delete noLabels['labels'];
    expect(errorsOf(noLabels)).toMatch(/no label for field guestName/);
    for (const [section, why] of [['review', /review needs groups/], ['info', /room_details needs blocks/]] as const) {
      const bare = clone();
      delete bare[section];
      expect(errorsOf(bare), section).toMatch(why);
    }
  });

  it('reports each missing copy key once', () => {
    const r = loadSiteSpec({ ...FULL, hints: { checkIn: 'step.dates.nope', nights: 'step.dates.nope' } }, ctx());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.filter((e) => /step\.dates\.nope/.test(e.detail))).toHaveLength(1);
  });

  it('without a context only the shape is checked', () => {
    expect(loadSiteSpec({ ...FULL, labels: { nope: 'step.name.title' } }).ok).toBe(true);
  });
});

// ---- properties -------------------------------------------------------------------------------

const arbKey = fc.stringMatching(/^[a-z][a-zA-Z0-9_.]{1,24}$/);
const arbField = fc.stringMatching(/^[A-Za-z][A-Za-z0-9_]{0,20}$/).filter((n) => !['prototype', 'constructor'].includes(n));
const arbStep = fc.stringMatching(/^[a-z][a-zA-Z0-9_]{0,20}$/);
const arbParams = fc.dictionary(fc.stringMatching(/^[NDPT][0-9]{1,3}$/), fc.stringMatching(/^\$data(\.[A-Za-z0-9_]{1,8}){1,3}$/), { maxKeys: 3 });
const arbChoice = fc.record(
  { lines: fc.array(arbKey, { maxLength: 8 }), button: arbKey, more: arbKey, n: fc.integer({ min: 1, max: 64 }) },
  { requiredKeys: [] },
);
const arbData = fc.stringMatching(/^\$data(\.[A-Za-z0-9_]{1,8}){1,3}$/);
const arbLine = fc.record({ term: arbKey, value: fc.oneof(arbKey, arbData), kind: fc.constantFrom('text', 'price', 'total') }, { requiredKeys: ['term', 'value'] });
const arbGroup = fc.record({ id: arbStep, step: arbStep, change: arbKey, lines: fc.array(arbLine, { minLength: 1, maxLength: 3 }) }, { requiredKeys: ['id', 'lines'] });
const arbBlock = fc.record({ text: fc.oneof(arbKey, arbData), params: arbParams }, { requiredKeys: ['text'] });
const arbInfo = fc.record(
  { blocks: fc.array(arbBlock, { minLength: 1, maxLength: 3 }), details: fc.record({ text: arbKey, fields: fc.array(fc.stringMatching(/^[A-Za-z][A-Za-z0-9_]{0,8}(\.[A-Za-z0-9_]{1,8}){1,2}$/), { maxLength: 3 }) }) },
  { requiredKeys: ['blocks'] },
);
const arbSpec: fc.Arbitrary<SiteSpec> = fc.record(
  {
    version: fc.constant(1 as const),
    labels: fc.dictionary(arbField, arbKey, { maxKeys: 4 }),
    hints: fc.dictionary(arbField, arbKey, { maxKeys: 4 }),
    submit: fc.dictionary(arbStep, arbKey, { maxKeys: 4 }),
    cancel: fc.dictionary(arbStep, arbKey, { maxKeys: 3 }),
    titleParams: fc.dictionary(arbStep, arbParams, { maxKeys: 3 }),
    choices: fc.dictionary(arbField, arbChoice, { maxKeys: 3 }),
    review: fc.dictionary(arbStep, fc.array(arbGroup, { minLength: 1, maxLength: 3 }), { maxKeys: 2 }),
    info: fc.dictionary(arbStep, arbInfo, { maxKeys: 2 }),
  },
  { requiredKeys: ['version'] },
) as unknown as fc.Arbitrary<SiteSpec>;

describe('loadSiteSpec: properties', () => {
  it('any valid spec survives a JSON round trip unchanged', () => {
    fc.assert(
      fc.property(arbSpec, (spec) => {
        const r = loadSiteSpec(JSON.parse(JSON.stringify(spec)));
        expect(r.ok).toBe(true);
        if (r.ok) expect(r.spec).toEqual(spec);
      }),
      { numRuns: 200 },
    );
  });

  it('any unknown key, at the top level or in a choice, is refused', () => {
    fc.assert(
      fc.property(arbSpec, fc.stringMatching(/^[a-z][a-zA-Z]{2,10}$/).filter((k) => !['version', 'labels', 'hints', 'submit', 'cancel', 'titleParams', 'choices', 'review', 'info', 'lines', 'button', 'more'].includes(k)), (spec, extra) => {
        expect(loadSiteSpec({ ...spec, [extra]: 1 }).ok).toBe(false);
        expect(loadSiteSpec({ ...spec, choices: { f: { [extra]: 1 } } }).ok).toBe(false);
      }),
      { numRuns: 100 },
    );
  });

  it('any n outside 1..64 or not whole is refused', () => {
    fc.assert(
      fc.property(fc.oneof(fc.integer({ max: 0 }), fc.integer({ min: 65 }), fc.double({ noInteger: true, noNaN: true })), (n) => {
        expect(loadSiteSpec({ version: 1, choices: { room: { n } } }).ok).toBe(false);
      }),
      { numRuns: 100 },
    );
  });
});

describe('precompiled validator (the browser cannot compile at runtime under the CSP)', () => {
  it('the schema precompiles, and the standalone code agrees with the runtime validator', () => {
    const ajv = new Ajv2020({ strict: true, allErrors: true, code: { source: true } });
    const code = standaloneCode(ajv, ajv.compile(schema));
    const module = { exports: {} as unknown };
    const equal = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
    const require = (name: string): unknown => {
      if (name === 'ajv/dist/runtime/equal') return { default: equal };
      throw new Error(`unexpected require ${name}`);
    };
    new Function('module', 'exports', 'require', code)(module, module.exports, require);
    const precompiled = module.exports as SpecValidator;
    for (const input of [FULL, { version: 1 }, { ...FULL, extra: 1 }, { ...FULL, choices: { room: { n: 0 } } }, { version: 1, labels: { a: 'Bad Key' } }]) {
      expect(loadSiteSpec(input, undefined, precompiled).ok).toBe(loadSiteSpec(input).ok);
    }
  });
});

describe('loadSiteSpec: a review line may show a vault field (D-111, SC 3.3.4)', () => {
  const vline = (value: string, kind?: string) => ({ term: 'test.term.room', value, ...(kind ? { kind } : {}) });
  const withGuest = (...lines: object[]): Record<string, unknown> => ({ ...clone(), review: { review: [...FULL.review.review, { id: 'guest', lines }] } });
  const guests = [vline('$vault.guestName'), vline('$vault.guestEmail')];

  it('accepts the guest name and email, which are the vault fields of guest_details, and returns them as written', () => {
    expect(errorsOf(withGuest(...guests))).toBe('');
    const r = loadSiteSpec(withGuest(...guests));
    expect(r.ok && r.spec.review?.['review']?.at(-1)?.lines.map((l) => l.value)).toEqual(['$vault.guestName', '$vault.guestEmail']);
  });

  it.each([
    ['a flow field that is not personal', '$vault.checkIn', /group guest: \$vault\.checkIn is not a vault field of the flow/],
    ['a field no step has', '$vault.nosuch', /group guest: \$vault\.nosuch is not a vault field of the flow/],
    ['a name like an inherited property', '$vault.constructor', /\$vault\.constructor is not a vault field of the flow/],
  ])('rejects %s', (_n, value, why) => {
    expect(errorsOf(withGuest(vline(value)))).toMatch(why);
  });

  it.each(['price', 'total'])('rejects a vault value drawn as a %s: it is text, never an amount', (kind) => {
    expect(errorsOf(withGuest(vline('$vault.guestName', kind)))).toMatch(/\$vault\.guestName is not a price/);
  });

  it.each([
    ['no field', '$vault'], ['an empty field', '$vault.'], ['a path of two', '$vault.guest.name'], ['a digit first', '$vault.1x'],
    ['a space', '$vault.has space'], ['another case', '$Vault.guestName'], ['another root', '$vaults.guestName'], ['64 characters and one more', `$vault.${'k'.repeat(65)}`],
  ])('the schema rejects %s', (_n, value) => {
    expect(loadSiteSpec(withGuest(vline(value))).ok).toBe(false);
  });

  it('the schema takes a vault field of 1 to 64 characters, and exactly those (property)', () => {
    const name = fc.stringMatching(/^[A-Za-z0-9_ .$-]{0,70}$/);
    fc.assert(
      fc.property(name, (field) => {
        const expected = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/.test(field);
        expect(loadSiteSpec(withGuest(vline(`$vault.${field}`))).ok).toBe(expected);
      }),
      { numRuns: 300 },
    );
  });

  it('a vault field is a review value and nothing else: not an info text, a param, a title param or a term', () => {
    const v = '$vault.guestName';
    const bad = [
      { ...clone(), info: { result: { blocks: [{ text: v }] } } },
      { ...clone(), info: { result: { blocks: [{ text: 'result.ref', params: { P1: v } }] } } },
      { ...clone(), titleParams: { choose_room: { N1: v } } },
      { ...clone(), review: { review: [{ id: 'g', lines: [{ term: v, value: v }] }] } },
      { ...clone(), review: { review: [{ id: 'g', label: v, lines: [vline(v)] }] } },
    ];
    for (const input of bad) expect(loadSiteSpec(input).ok).toBe(false);
  });
});

describe('loadSiteSpec: More details entries, a path alone or with its label (D-98)', () => {
  type Fields = { info: { room_details: { details: { fields: unknown } } } };
  const withFields = (fields: unknown): Record<string, unknown> => {
    const s = clone() as unknown as Fields;
    s.info.room_details.details.fields = fields;
    return s as unknown as Record<string, unknown>;
  };
  const NAMED = { path: 'get_room_details.accessibility', term: 'step.details.moreCount' };

  it('accepts a path alone, a path with a term, and a mix, and returns them as written', () => {
    for (const fields of [['get_room_details.accessibility'], [NAMED], [NAMED, 'get_room_details.floor']]) {
      const input = withFields(fields);
      expect(loadSiteSpec(input, ctx())).toEqual({ ok: true, spec: input });
    }
  });

  it.each([
    ['an entry with no term', { path: 'get_room_details.accessibility' }],
    ['an entry with no path', { term: 'step.details.moreCount' }],
    ['a term that is not a copy key', { ...NAMED, term: 'Not A Key' }],
    ['a path that is not a data path', { ...NAMED, path: 'accessibility' }],
    ['an unknown key in an entry', { ...NAMED, colour: 'red' }],
    ['an entry that is a number', 7],
  ])('refuses %s', (_name, entry) => {
    expect(loadSiteSpec(withFields([entry])).ok).toBe(false);
  });

  it('refuses a term the copy table lacks, naming the key and no value (negative)', () => {
    expect(errorsOf(withFields([{ ...NAMED, term: 'no.such.term' }]))).toMatch(/no\.such\.term/);
  });

  it('reads the path of a named entry like a plain one: an action that does not exist is refused', () => {
    expect(errorsOf(withFields([{ path: 'no_such_action.list', term: 'step.details.moreCount' }]))).toMatch(/no_such_action/);
  });
});
