/** PR-08 (I2): every binding is type-compatible. Positive and negative. */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { checkBindings } from '../../src/compile/invariants/typed-bindings';
import type { BindingContext } from '../../src/compile/invariants/typed-bindings';
import type { NodeSpec } from './fixtures';
import { actionMap, contract, node, planOf } from './fixtures';

const hold = contract('hold_room', 'write', {
  type: 'object',
  properties: {
    room: { type: 'string' },
    checkIn: { type: 'string', format: 'date' },
    nights: { type: 'integer', minimum: 1, maximum: 14 },
    guests: { type: 'integer', minimum: 1, maximum: 6 },
    size: { type: 'string', enum: ['single', 'double'] },
    breakfast: { type: 'boolean' },
    budget: { type: 'number' },
    tags: { type: 'array', items: { type: 'string' } },
    extras: { type: 'object', properties: {} },
  },
});
const search = contract('search_rooms', 'read', { type: 'object', properties: {} }, {
  type: 'object',
  properties: {
    count: { type: 'integer' },
    rooms: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, name: { type: 'string' } } } },
  },
});
const ctx: BindingContext = {
  actions: actionMap(hold, search),
  intents: new Set(['choose', 'next', 'back', 'change']),
  targets: new Map(
    ['room', 'checkIn', 'nights', 'guests', 'size', 'breakfast', 'budget', 'tags', 'extras'].map((f) => [
      f,
      { action: 'hold_room', arg: f },
    ]),
  ),
};

const LIST = { items_from: '$data.search_rooms.rooms', item: { title: '$item.name', lines: [], button: 'action.choose.label' } };
const field = (c: string, f: string, withList = false): NodeSpec => ({
  c,
  text: 'step.field.label',
  bind: { action: '$flow.choose', field: f },
  ...(withList ? LIST : {}),
});

/** Oracle written from the type table in accessibility.md and technical-doc §5.5, not from the code. */
const GOOD: NodeSpec[] = [
  field('ss-date', 'checkIn'), field('ss-stepper', 'nights'), field('ss-stepper', 'guests'),
  field('ss-text', 'nights'), field('ss-text', 'budget'), field('ss-text', 'room'),
  field('ss-choice-cards', 'room', true), field('ss-choice-list', 'room', true),
  field('ss-choice-cards', 'size'), field('ss-choice-list', 'size'), field('ss-choice-list', 'breakfast'),
  { c: 'ss-button', label: 'action.choose.label', bind: { action: '$flow.choose' } },
  { c: 'ss-button', label: 'action.hold_room.label', bind: { action: '$flow.hold_room' } },
  // catalog 0.2.0: inputs bind a field only, no action (D-45)
  { c: 'ss-date', label: 'step.dates.label', bind: { field: 'checkIn' } },
  { c: 'ss-stepper', label: 'step.nights.label', bind: { field: 'nights' }, min: 1, max: 14 },
  { c: 'ss-stepper', label: 'step.nights.label', bind: { field: 'nights' }, min: 2, max: 5 },
  { c: 'ss-choice-list', legend: 'step.size.legend', bind: { field: 'size' }, options: [{ value: 'single', label: 'size.single' }] },
  { c: 'ss-choice-list', legend: 'step.room.legend', bind: { field: 'room' }, items_from: '$data.search_rooms.rooms', item: { value: '$item.id', label: '$item.name' } },
  { c: 'ss-date', label: 'step.dates.label', bind: { field: 'checkIn' }, min: '$data.search_rooms.count' },
  { c: 'ss-review', text: 'review.title', groups: [{ id: 'stay', lines: [{ term: 'review.count', value: '$data.search_rooms.count' }], change: { label: 'action.change.label', action: '$flow.change' } }] },
  { c: 'ss-heading', level: 1, text: 'step.room.title', params: { N1: '$data.search_rooms.count' } },
];
const BAD: [string, NodeSpec][] = [
  ['date control for an integer', field('ss-date', 'nights')],
  ['stepper for a date', field('ss-stepper', 'checkIn')],
  ['text box for a date', field('ss-text', 'checkIn')],
  ['stepper for an unbounded number', field('ss-stepper', 'budget')],
  ['stepper for a string', field('ss-stepper', 'room')],
  ['date for a plain string', field('ss-date', 'room')],
  ['text box for an enum (a closed set is chosen)', field('ss-text', 'size')],
  ['stepper for an enum', field('ss-stepper', 'size')],
  ['text box for a boolean', field('ss-text', 'breakfast')],
  ['choice of strings with no options and no enum', field('ss-choice-cards', 'room')],
  ['choice for an array argument', field('ss-choice-list', 'tags', true)],
  ['text box for an object argument', field('ss-text', 'extras')],
  ['field that fills no argument', field('ss-text', 'unmapped')],
  ['field control without a field', { c: 'ss-text', text: 'a.b', bind: { action: '$flow.choose' } }],
  ['button without a binding', { c: 'ss-button', label: 'action.choose.label' }],
  ['date control without a binding', { c: 'ss-date', text: 'a.b' }],
  ['binding to an unknown action', { c: 'ss-button', label: 'a.b', bind: { action: '$flow.nope' } }],
  ['binding from a non-flow root', { c: 'ss-button', label: 'a.b', bind: { action: '$data.hold_room' } }],
  ['data binding to a missing field', { c: 'ss-heading', level: 1, text: 'a.b', params: { N1: '$data.search_rooms.nothing' } }],
  ['data binding to an unregistered action', { c: 'ss-heading', level: 1, text: 'a.b', params: { N1: '$data.ghost.count' } }],
  ['items_from that is not a list', { c: 'ss-choice-list', text: 'a.b', bind: { action: '$flow.choose', field: 'room' }, items_from: '$data.search_rooms.count' }],
  ['button with a field and no action', { c: 'ss-button', label: 'a.b', bind: { field: 'room' } }],
  ['cards without an action', { c: 'ss-choice-cards', bind: { field: 'room' }, items_from: '$data.search_rooms.rooms', item: { title: '$item.name', lines: [], button: 'a.b' } }],
  ['input with an action but no field', { c: 'ss-date', label: 'a.b', bind: { action: '$flow.choose' } }],
  ['choice list without a field', { c: 'ss-choice-list', legend: 'a.b', bind: { action: '$flow.choose' }, options: [] }],
  ['stepper wider than the argument', { c: 'ss-stepper', label: 'a.b', bind: { field: 'nights' }, min: 1, max: 15 }],
  ['stepper starting below the argument', { c: 'ss-stepper', label: 'a.b', bind: { field: 'guests' }, min: 0, max: 6 }],
  ['date bound to a field that does not exist', { c: 'ss-date', label: 'a.b', bind: { field: 'checkIn' }, min: '$data.search_rooms.nothing' }],
  ['review value that does not resolve', { c: 'ss-review', text: 'a.b', groups: [{ id: 'g', lines: [{ term: 'a.t', value: '$data.search_rooms.nothing' }] }] }],
  ['review Change that fires an unknown action', { c: 'ss-review', text: 'a.b', groups: [{ id: 'g', lines: [{ term: 'a.t', value: 'a.v' }], change: { label: 'a.c', action: '$flow.ghost' } }] }],
  ['list row label bound outside the data', { c: 'ss-choice-list', legend: 'a.b', bind: { field: 'room' }, items_from: '$data.search_rooms.rooms', item: { value: '$item.id', label: '$data.ghost.name' } }],
  ['$item binding outside a list', { c: 'ss-heading', level: 2, text: 'a.b', params: { N1: '$item.name' } }],
];

describe('I2 typed bindings', () => {
  it('accepts every compatible component and binding', () => {
    fc.assert(
      fc.property(fc.array(fc.constantFrom(...GOOD), { minLength: 1, maxLength: 8 }), (specs) =>
        checkBindings(planOf(specs.map(node)), ctx).ok,
      ),
    );
  });

  it.each(BAD)('rejects %s', (_name, spec) => {
    const r = checkBindings(planOf([node(spec)]), ctx);
    expect(r.ok).toBe(false);
    expect(r.errors.every((e) => e.code === 'INVARIANT' && e.detail.startsWith('I2:'))).toBe(true);
  });

  it('one bad node among good ones always fails, wherever it sits', () => {
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom(...GOOD), { maxLength: 6 }),
        fc.constantFrom(...BAD),
        fc.nat(),
        (good, [, bad], at) => {
          const list = good.map(node);
          list.splice(at % (list.length + 1), 0, node(bad));
          return !checkBindings(planOf(list), ctx).ok;
        },
      ),
      { numRuns: 500 },
    );
  });

  it('names the node and rule, never the bound field value', () => {
    const r = checkBindings(planOf([node(field('ss-date', 'nights'))]), ctx);
    expect(r.errors[0]?.detail).toBe('I2: node 0: component cannot fill the type of argument for nights');
  });
});
