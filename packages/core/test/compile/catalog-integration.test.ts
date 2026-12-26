/**
 * The real catalog.schema.json (owned by catalog-ui) and types/screen-plan.ts must agree with
 * schemas/screen-plan.schema.json (D-45). Each example below is checked by the TypeScript
 * compiler (`satisfies ScreenNode`) AND by Ajv under the real catalog, so a type that drifts from
 * the schema, or a schema that drifts from the type, fails here. Kept apart from the unit tests
 * so a catalog edit shows up in this file and nowhere else.
 */
import { describe, expect, it } from 'vitest';
import { catalogAllowlist } from '../../src/compile/catalog-allowlist';
import { validatePlan } from '../../src/compile/validate';
import { buildValidators } from '../../src/compile/validators-build';
import type { ScreenNode, ScreenPlan } from '../../src/types';
import { key, node, path, planOf } from './fixtures';
import { realCatalog, schemaSet } from './schemas';

const k = key('step.room.title');
const examples = {
  'ss-heading': { c: 'ss-heading', level: 1, text: k, params: { N1: path('$data.search_rooms.count') } },
  'ss-button': { c: 'ss-button', label: k, bind: { action: path('$flow.choose') }, variant: 'primary', fullWidth: true },
  'ss-status': { c: 'ss-status' },
  'ss-text-block': { c: 'ss-text-block', text: k, params: { N1: path('$data.q.total') } },
  'ss-more-details': { c: 'ss-more-details', text: k, count: path('$hidden.count') },
  'ss-review': {
    c: 'ss-review',
    text: k,
    groups: [
      {
        id: 'stay',
        label: k,
        lines: [{ term: k, value: path('$data.q.total'), kind: 'total' }, { term: k, value: key('review.value') }],
        change: { label: k, action: path('$flow.change') },
      },
    ],
  },
  'ss-dialog-presenter': { c: 'ss-dialog-presenter' },
  'ss-error-summary': { c: 'ss-error-summary', text: k },
  'ss-text': { c: 'ss-text', label: k, hint: k, bind: { field: 'guestName' }, type: 'email', autocomplete: 'email', multiline: false, required: true },
  'ss-stepper': { c: 'ss-stepper', label: k, hint: k, bind: { field: 'nights' }, min: 1, max: path('$data.q.max'), required: true },
  'ss-date': { c: 'ss-date', label: k, bind: { field: 'checkIn' }, min: path('$data.policies.checkInFrom'), max: path('$data.policies.last') },
  'ss-choice-list': { c: 'ss-choice-list', legend: k, hint: k, mode: 'radio', bind: { field: 'size' }, options: [{ value: 'single', label: k }] },
  'ss-choice-cards': {
    c: 'ss-choice-cards',
    bind: { action: path('$flow.choose'), field: 'room' },
    items_from: path('$data.search_rooms.rooms'),
    limit: 3,
    headingLevel: 2,
    item: { title: path('$item.name'), lines: [key('step.room.card.price')], button: key('action.choose.label') },
  },
  'ss-chart': { c: 'ss-chart', caption: k, summary: k, category: k, data: path('$data.q.series'), params: { N1: path('$data.q.total') } },
} satisfies Record<string, ScreenNode>;

const listFromData = {
  c: 'ss-choice-list',
  legend: k,
  bind: { action: path('$flow.choose'), field: 'room' },
  items_from: path('$data.search_rooms.rooms'),
  item: { value: path('$item.id'), label: path('$item.name') },
} satisfies ScreenNode;

describe('real catalog schema with the plan schema and the ScreenNode type', () => {
  const v = buildValidators({ ...schemaSet, catalog: realCatalog() });
  const accepts = (n: unknown): boolean => validatePlan(planOf([node(n as never)]), v.plan).ok;

  it('compiles in strict mode', () => {
    expect(typeof v.plan).toBe('function');
  });

  it('has a typed example for every component of the catalog (add one when the catalog grows)', () => {
    expect(Object.keys(examples).sort()).toEqual([...catalogAllowlist(realCatalog())].sort());
  });

  it.each([...Object.entries(examples), ['ss-choice-list (from data)', listFromData] as const])(
    'accepts the typed %s example',
    (_name, example) => {
      expect(accepts(example)).toBe(true);
    },
  );

  it.each([...Object.entries(examples), ['ss-choice-list (from data)', listFromData] as const])(
    'rejects the %s example with an unknown property or a missing component',
    (_name, example) => {
      expect(accepts({ ...example, onclick: 'x()' })).toBe(false);
      expect(accepts({ ...example, c: 'ss-unknown' })).toBe(false);
    },
  );

  it('rejects a choice list that has neither options nor a list from data', () => {
    const bare = Object.fromEntries(Object.entries(examples['ss-choice-list']).filter(([k]) => k !== 'options'));
    expect(accepts(bare)).toBe(false);
  });

  it('rejects a literal where a copy key is required, in every text slot', () => {
    expect(accepts({ ...examples['ss-heading'], text: 'Pick a room' })).toBe(false);
    expect(accepts({ ...examples['ss-date'], label: 'Arrival' })).toBe(false);
    expect(accepts({ ...examples['ss-choice-list'], legend: 'Pick' })).toBe(false);
    expect(accepts({ ...examples['ss-review'], groups: [{ id: 'g', lines: [{ term: 'Total', value: '$data.q.total' }] }] })).toBe(false);
    // A group name (D-95) is a copy key too, never a literal or a binding.
    const group = (label: string) => ({ ...examples['ss-review'], groups: [{ id: 'g', label, lines: [{ term: k, value: '$data.q.total' }] }] });
    expect(accepts(group(k))).toBe(true);
    expect(accepts(group('Guest details'))).toBe(false);
    expect(accepts(group('$data.q.name'))).toBe(false);
  });

  it('the plan schema lists exactly the ScreenPlan fields; only the optional ones are not required', () => {
    const fields = { v: 0, catalog: 0, step: 0, class: 0, nodes: 0, moreDetails: 0, page: 0, source: 0 } satisfies Record<keyof ScreenPlan, 0>;
    const optional = { page: 0 } satisfies Partial<Record<keyof ScreenPlan, 0>>;
    const plan = schemaSet.plan as { properties: object; required: string[]; additionalProperties: boolean };
    expect(Object.keys(plan.properties).sort()).toEqual(Object.keys(fields).sort());
    expect([...plan.required].sort()).toEqual(Object.keys(fields).filter((k) => !(k in optional)).sort());
    expect(plan.additionalProperties).toBe(false);
  });
});
