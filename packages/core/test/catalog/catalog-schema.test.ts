/**
 * catalog.schema.json: compiles under Ajv strict mode and accepts / rejects ScreenPlan nodes
 * as invariants I1 (allowlist), I4 (copy keys only) and docs/api-contracts.md §5 require.
 * VERIFY IN AJV: packages/core depends on ajv v8 (docs/dependencies.md), which ships
 * `ajv/dist/2020`; the root node_modules currently holds ajv 6 from ESLint, so this file runs
 * only after `npm i -w packages/core ajv`.
 */
import Ajv2020 from 'ajv/dist/2020';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const schemaText = readFileSync(new URL('../../schemas/catalog.schema.json', import.meta.url), 'utf8');

const schema = JSON.parse(schemaText) as {
  $id: string;
  $defs: Record<string, { const?: string; oneOf?: { $ref: string }[] }>;
};
const validate = new Ajv2020({ strict: true, allErrors: true }).compile(schema);

const valid = [
  { c: 'ss-heading', level: 1, text: 'step.room.title', params: { N1: '$data.search_rooms.count' } },
  { c: 'ss-heading', level: 6, text: 'step.room.note' },
  { c: 'ss-button', label: 'action.choose.label' },
  {
    c: 'ss-button',
    label: 'action.book_room.label',
    params: { P1: '$item.name' },
    bind: { action: '$flow.book_room' },
    variant: 'primary',
    fullWidth: true,
  },
  { c: 'ss-status' },
  { c: 'ss-text-block', text: 'step.room.description' },
  { c: 'ss-text-block', text: '$data.peer_answer.text', params: { P1: '$data.peer.name' } },
  { c: 'ss-more-details', text: 'step.room.more', count: '$hidden.count' },
  { c: 'ss-dialog-presenter' },
  { c: 'ss-error-summary', text: 'flow.error_summary.title' },
  {
    c: 'ss-choice-cards',
    bind: { action: '$flow.choose', field: 'room' },
    items_from: '$data.search_rooms.rooms',
    limit: 3,
    headingLevel: 2,
    item: { title: '$item.name', lines: ['step.room.card.price'], button: 'action.choose.label' },
  },
  {
    c: 'ss-choice-list',
    legend: 'step.guests.legend',
    mode: 'radio',
    bind: { field: 'bed_type' },
    options: [{ value: 'twin', label: 'option.bed.twin' }],
    required: true,
  },
  {
    c: 'ss-choice-list',
    legend: 'step.room.legend',
    bind: { action: '$flow.choose', field: 'room' },
    items_from: '$data.search_rooms.rooms',
    item: { value: '$item.id', label: '$item.name' },
  },
  { c: 'ss-date', label: 'field.arrival.label', bind: { field: 'arrival' }, min: '$data.today', required: true },
  { c: 'ss-stepper', label: 'field.guests.label', bind: { field: 'guests' }, min: 1, max: '$data.max_guests' },
  { c: 'ss-text', label: 'field.name.label', bind: { field: 'guest_name' }, type: 'text', autocomplete: 'name' },
  {
    c: 'ss-review',
    text: 'review.title',
    groups: [
      {
        id: 'price',
        lines: [
          { term: 'review.room', value: '$data.hold.room_name' },
          { term: 'review.cleaning_fee', value: '$data.hold.cleaning_fee', kind: 'price' },
          { term: 'review.total', value: '$data.hold.total', kind: 'total' },
          { term: 'review.cancellation', value: 'review.non_refundable' },
        ],
      },
      {
        id: 'guest',
        lines: [{ term: 'review.name', value: '$flow.answers.guest_name' }],
        change: { label: 'review.change_guest', action: '$flow.go_guest' },
      },
    ],
  },
];

const invalid: [string, unknown][] = [
  ['unknown component (I1)', { c: 'ss-unknown' }],
  ['plain element (I1)', { c: 'div' }],
  ['heading level 0', { c: 'ss-heading', level: 0, text: 'step.a' }],
  ['heading level 7', { c: 'ss-heading', level: 7, text: 'step.a' }],
  ['heading level 1.5', { c: 'ss-heading', level: 1.5, text: 'step.a' }],
  ['heading without level', { c: 'ss-heading', text: 'step.a' }],
  ['literal heading text (I4)', { c: 'ss-heading', level: 1, text: 'Choose a room' }],
  ['literal button label (I4)', { c: 'ss-button', label: 'Book now' }],
  ['button without label', { c: 'ss-button' }],
  ['unknown binding root', { c: 'ss-button', label: 'a.b', bind: { action: '$evil.run' } }],
  ['binding without root', { c: 'ss-button', label: 'a.b', bind: { action: 'book_room' } }],
  ['bad param token id', { c: 'ss-heading', level: 1, text: 'a.b', params: { x1: '$data.n' } }],
  ['unknown variant', { c: 'ss-button', label: 'a.b', variant: 'danger' }],
  ['event handler prop', { c: 'ss-button', label: 'a.b', onclick: 'x()' }],
  ['status text comes from the flow at run time, not the plan', { c: 'ss-status', text: 'status.slow' }],
  ['literal text block (I4)', { c: 'ss-text-block', text: 'Rooms are quiet.' }],
  ['text block without text', { c: 'ss-text-block' }],
  ['more-details without a count (I6)', { c: 'ss-more-details', text: 'step.room.more' }],
  ['more-details count must be a binding', { c: 'ss-more-details', text: 'step.room.more', count: 2 }],
  ['more-details with a literal summary (I4)', { c: 'ss-more-details', text: '2 more details', count: '$hidden.count' }],
  ['dialog presenter takes no plan properties', { c: 'ss-dialog-presenter', text: 'confirm.title' }],
  ['error summary without a heading', { c: 'ss-error-summary' }],
  ['error summary with a literal heading (I4)', { c: 'ss-error-summary', text: 'There is a problem' }],
  [
    'error summary entries come from the flow at run time, not the plan',
    { c: 'ss-error-summary', text: 'flow.error_summary.title', items: [{ text: 'a.b', field: 'name' }] },
  ],
  ['choice cards without an item template', { c: 'ss-choice-cards', bind: { action: '$flow.choose' }, items_from: '$data.rooms' }],
  [
    'choice cards with a literal button label (I4)',
    {
      c: 'ss-choice-cards',
      bind: { action: '$flow.choose' },
      items_from: '$data.rooms',
      item: { title: '$item.name', lines: [], button: 'Choose' },
    },
  ],
  ['choice list without options or items_from', { c: 'ss-choice-list', legend: 'step.a', bind: { field: 'f' } }],
  [
    'choice list required must be a boolean',
    { c: 'ss-choice-list', legend: 'step.a', bind: { field: 'f' }, options: [], required: 'yes' },
  ],
  ['choice list with an unknown mode', { c: 'ss-choice-list', legend: 'step.a', mode: 'dropdown', bind: { field: 'f' }, options: [] }],
  ['date with a literal label (I4)', { c: 'ss-date', label: 'Arrival', bind: { field: 'arrival' } }],
  ['date without a field binding', { c: 'ss-date', label: 'field.arrival.label', bind: {} }],
  ['stepper with a fractional limit', { c: 'ss-stepper', label: 'field.guests.label', bind: { field: 'g' }, min: 1.5 }],
  ['text with an unknown input type', { c: 'ss-text', label: 'field.a.label', bind: { field: 'a' }, type: 'password' }],
  ['text with an unsafe autocomplete token', { c: 'ss-text', label: 'field.a.label', bind: { field: 'a' }, autocomplete: 'on" onfocus=x' }],
  ['review without groups', { c: 'ss-review' }],
  ['review with an empty group list', { c: 'ss-review', groups: [] }],
  ['review group without lines', { c: 'ss-review', groups: [{ id: 'price', lines: [] }] }],
  [
    'review line with a literal term (I4)',
    { c: 'ss-review', groups: [{ id: 'price', lines: [{ term: 'Cleaning fee', value: '$data.fee' }] }] },
  ],
  [
    'review line without a value',
    { c: 'ss-review', groups: [{ id: 'price', lines: [{ term: 'review.fee' }] }] },
  ],
  [
    'review line with an unknown kind',
    { c: 'ss-review', groups: [{ id: 'price', lines: [{ term: 'review.fee', value: '$data.fee', kind: 'hidden' }] }] },
  ],
  [
    'review change without an action',
    {
      c: 'ss-review',
      groups: [{ id: 'guest', lines: [{ term: 'review.a', value: '$data.a' }], change: { label: 'review.change' } }],
    },
  ],
  [
    'review group id with capitals',
    { c: 'ss-review', groups: [{ id: 'Guest', lines: [{ term: 'review.a', value: '$data.a' }] }] },
  ],
];

describe('catalog.schema.json', () => {
  it('is catalog version 0.3.0', () => {
    expect(schema.$defs['catalogVersion']?.const).toBe('0.3.0');
    expect(schema.$id.endsWith(':0.3.0')).toBe(true);
  });

  it('allows exactly the components that are defined', () => {
    const allowed = (schema.$defs['node']?.oneOf ?? []).map((o) => o.$ref.replace('#/$defs/', ''));
    const defined = Object.keys(schema.$defs).filter((k) => k.startsWith('ss-'));
    expect([...allowed].sort()).toEqual([...defined].sort());
  });

  for (const node of valid) {
    it(`accepts ${JSON.stringify(node)}`, () => {
      expect(validate(node), JSON.stringify(validate.errors)).toBe(true);
    });
  }

  for (const [why, node] of invalid) {
    it(`rejects: ${why}`, () => {
      expect(validate(node)).toBe(false);
    });
  }
});
