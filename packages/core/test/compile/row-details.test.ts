// Catalog 0.4.0, "More about this room" on a list row (RowTemplate.details). Each invariant that reads a list row
// still holds with the disclosure: I1 (the real catalog schema), I2 (bindings), I4 (every text is a copy key) and
// I6 (the disclosure only ever counts MORE as shown, never less). Positive and negative cases for each.
import { describe, expect, it } from 'vitest';
import { catalogAllowlist } from '../../src/compile/catalog-allowlist';
import { checkBindings } from '../../src/compile/invariants/typed-bindings';
import type { BindingContext } from '../../src/compile/invariants/typed-bindings';
import { checkTextRefs } from '../../src/compile/invariants/fidelity';
import { checkParity } from '../../src/compile/invariants/parity';
import { validatePlan } from '../../src/compile/validate';
import { buildValidators } from '../../src/compile/validators-build';
import type { ScreenNode } from '../../src/types';
import { actionMap, contract, copyOf, node, planOf } from './fixtures';
import { realCatalog, schemaSet } from './schemas';

const copy = copyOf({
  'step.room.row': { text: '⟦P1⟧, ⟦N1⟧ a night', params: ['name', 'pricePerNight'] },
  'step.room.details': { text: 'More about ⟦P1⟧', params: ['name'] },
  'step.details.floor': { text: 'Floor ⟦N1⟧', params: ['floor'] },
  'room.fact.cleaning': { text: 'Cleaning fee: ⟦N1⟧', params: ['cleaningFee'] },
  'step.room.legend': { text: 'Choose a room' },
  'action.choose.label': { text: 'Choose', boundTo: 'choose' },
});

const LINES = ['$item.breakfast', 'step.details.floor', 'room.fact.cleaning', '$item.accessibility'];
const list = (details: unknown, fed = true): ScreenNode =>
  node({
    c: 'ss-choice-list', legend: 'step.room.legend', bind: { action: '$flow.choose', field: 'room' }, ...(fed ? { items_from: '$data.search_rooms.rooms' } : {}),
    item: { value: '$item.id', label: 'step.room.row', ...(details === undefined ? {} : { details }) },
  });
const good = { text: 'step.room.details', lines: LINES };

describe('I1 and the plan schema: the real catalog 0.4.0', () => {
  const v = buildValidators({ ...schemaSet, catalog: realCatalog() });
  const accepts = (n: ScreenNode): boolean => validatePlan(planOf([n]), v.plan).ok;

  it('knows ss-choice-list and accepts a row with details', () => {
    expect(catalogAllowlist(realCatalog()).has('ss-choice-list')).toBe(true);
    expect(accepts(list(good))).toBe(true);
    expect(accepts(list(undefined))).toBe(true);
  });

  it.each([
    ['a literal sentence as the summary', { ...good, text: 'More about this room' }],
    ['a binding as the summary', { ...good, text: '$item.name' }],
    ['a literal line that is not a copy key or a binding', { ...good, lines: ['Breakfast is included'] }],
    ['no lines at all', { ...good, lines: [] }],
    ['no summary', { lines: LINES }],
    ['an extra property (markup smuggled in)', { ...good, html: '<b>x</b>' }],
  ])('rejects %s', (_name, details) => {
    expect(accepts(list(details))).toBe(false);
  });
});

describe('I2 typed bindings: an $item line is a binding of the list it sits in', () => {
  const rooms = contract('search_rooms', 'read', { type: 'object', properties: {} }, {
    type: 'object',
    properties: { rooms: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, name: { type: 'string' } } } } },
  });
  const ctx: BindingContext = {
    actions: actionMap(rooms, contract('hold_room', 'write', { type: 'object', properties: { room: { type: 'string' } } })),
    intents: new Set(['choose']),
    targets: new Map([['room', { action: 'hold_room', arg: 'room' }]]),
  };

  it('passes inside a list fed from data', () => {
    expect(checkBindings(planOf([list(good)]), ctx).ok).toBe(true);
  });

  it('fails when the same row has no list to read from', () => {
    expect(checkBindings(planOf([list(good, false)]), ctx).ok).toBe(false);
  });
});

describe('I4 fidelity: every text of the disclosure is a copy key that exists', () => {
  it('passes with real keys and $item values', () => {
    expect(checkTextRefs(planOf([list(good)]), copy).ok).toBe(true);
  });

  it.each([
    ['a summary that is not in the table', { ...good, text: 'step.room.unknown' }],
    ['a summary that is a literal sentence', { ...good, text: 'More about this room' }],
    ['a summary that is a binding', { ...good, text: '$item.name' }],
    ['a line key that is not in the table', { ...good, lines: ['room.fact.nope'] }],
    ['a line that is a sentence, not a key', { ...good, lines: ['Breakfast is included'] }],
  ])('fails on %s', (_name, details) => {
    const r = checkTextRefs(planOf([list(details)]), copy);
    expect(r.ok).toBe(false);
    expect(r.errors.every((e) => e.detail.startsWith('I4:'))).toBe(true);
  });
});

describe('I6 parity: the disclosure counts as showing more, never less', () => {
  const row = ['name', 'pricePerNight'];
  const facts = ['breakfast', 'accessibility', 'floor', 'cleaningFee'];

  it('without details, the facts are not shown (the plan is as before)', () => {
    const r = checkParity(planOf([list(undefined)]), { originalFields: [...row, ...facts], copy });
    expect(r.ok).toBe(false);
    expect(r.errors.map((e) => e.detail).sort()).toEqual(facts.map((f) => `I6: field ${f} is neither shown nor under More details`).sort());
  });

  it('with details, the bound values and the params of the line keys count as shown', () => {
    expect(checkParity(planOf([list(good)]), { originalFields: [...row, ...facts], copy }).ok).toBe(true);
  });

  it('the row fields still count exactly as before', () => {
    expect(checkParity(planOf([list(good)]), { originalFields: row, copy }).ok).toBe(true);
    expect(checkParity(planOf([list(good)]), { originalFields: [...row, 'shower'], copy }).ok).toBe(false);
  });

  it('a field named only by a key that is missing from the copy stays unshown', () => {
    expect(checkParity(planOf([list(good)]), { originalFields: ['cleaningFee'] }).ok).toBe(false); // no copy map: params unknown
  });
});
