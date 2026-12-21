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
];

describe('catalog.schema.json', () => {
  it('is catalog version 0.1.0', () => {
    expect(schema.$defs['catalogVersion']?.const).toBe('0.1.0');
    expect(schema.$id.endsWith(':0.1.0')).toBe(true);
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
