// ss-chart on the plan path (T-251, W2-04; audit-findings.txt section 11 P4): the catalog schema (I1), typed bindings (I2),
// copy keys (I4), what a plan puts on screen (I6, I8) and the render tree. Each rule has a case that passes and a case
// that is refused. The drawing, the table and the order are proved in a browser by tests/one-step/ss-chart.pw.ts.
import Ajv2020 from 'ajv/dist/2020';
import fc from 'fast-check';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { renderPlan } from '../../src/compile/render';
import type { RenderEnv, Tree } from '../../src/compile/render';
import { checkTextRefs } from '../../src/compile/invariants/fidelity';
import { checkBindings } from '../../src/compile/invariants/typed-bindings';
import type { BindingContext } from '../../src/compile/invariants/typed-bindings';
import { shownFields } from '../../src/compile/plan-walk';
import { createDataStore } from '../../src/data/store';
import { buildCopyTable } from '../../src/text/tables';
import type { CopyTableFile, JsonValue, ScreenNode, ScreenPlan } from '../../src/types';
import { glossary } from '../text/glossary';
import { actionMap, contract, copyOf, node, planOf } from './fixtures';

const CHART = { labels: ['Week 1', 'Week 2'], series: [{ name: 'Garden room', values: [4, 6] }] };

const stats = contract('room_stats', 'read', { type: 'object', properties: {} }, {
  type: 'object',
  properties: {
    labels: { type: 'array', items: { type: 'string' } },
    series: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, values: { type: 'array', items: { type: 'number' } } } } },
  },
});
const count = contract('count_rooms', 'read', { type: 'object', properties: {} }, { type: 'object', properties: { total: { type: 'integer' } } });
const ctx: BindingContext = { actions: actionMap(stats, count), intents: new Set(['choose', 'next', 'back']), targets: new Map() };

const chart = (over: Record<string, unknown> = {}): ScreenNode =>
  node({ c: 'ss-chart', caption: 'chart.caption', data: '$data.room_stats', ...over });
const h1 = node({ c: 'ss-heading', level: 1, text: 'step.room.title' });
const faults = (n: ScreenNode): string[] => checkBindings(planOf([n]), ctx).errors.map((e) => e.detail);

describe('I1 the catalog schema: a chart has a bound data path and a caption key, and nothing else', () => {
  const schema = JSON.parse(readFileSync(new URL('../../schemas/catalog.schema.json', import.meta.url), 'utf8')) as object;
  const validate = new Ajv2020({ strict: true, allErrors: true }).compile(schema);

  it('accepts a chart with a caption, bound data, and the optional summary, category and params', () => {
    expect(validate({ c: 'ss-chart', caption: 'chart.caption', data: '$data.room_stats' })).toBe(true);
    expect(validate({ c: 'ss-chart', caption: 'chart.caption', data: '$data.room_stats', summary: 'chart.summary', category: 'chart.category' })).toBe(true);
    expect(validate({ c: 'ss-chart', caption: 'chart.caption', data: '$data.room_stats', summary: '$data.room_stats.summary' })).toBe(true);
    expect(validate({ c: 'ss-chart', caption: 'chart.caption', data: '$data.room_stats', params: { N1: '$data.count_rooms.total' } })).toBe(true);
  });

  it.each([
    ['no caption', { c: 'ss-chart', data: '$data.room_stats' }],
    ['no data', { c: 'ss-chart', caption: 'chart.caption' }],
    ['a sentence for a caption', { c: 'ss-chart', caption: 'Rooms by week', data: '$data.room_stats' }],
    ['a binding for a caption', { c: 'ss-chart', caption: '$data.room_stats.title', data: '$data.room_stats' }],
    ['a binding for the category', { c: 'ss-chart', caption: 'chart.caption', category: '$data.room_stats.title', data: '$data.room_stats' }],
    ['the numbers written inline', { c: 'ss-chart', caption: 'chart.caption', data: CHART }],
    ['a data value that is not a binding', { c: 'ss-chart', caption: 'chart.caption', data: 'room_stats' }],
    ['a property no chart has', { c: 'ss-chart', caption: 'chart.caption', data: '$data.room_stats', html: '<b>x</b>' }],
    ['a sentence for the summary', { c: 'ss-chart', caption: 'chart.caption', data: '$data.room_stats', summary: 'Week 2 was busiest.' }],
  ])('refuses %s', (_why, bad) => {
    expect(validate(bad)).toBe(false);
  });
});

describe('I2 typed bindings: the chart data is a $data path that resolves to an object with labels and series', () => {
  it('accepts a path that resolves to such an object', () => {
    expect(faults(chart())).toEqual([]);
  });

  it('refuses a path that does not resolve in any output schema', () => {
    const f = faults(chart({ data: '$data.room_stats_typo' }));
    expect(f.join('; ')).toMatch(/does not resolve in an output schema/);
  });

  it('refuses a path that resolves to something else than { labels, series }', () => {
    expect(faults(chart({ data: '$data.count_rooms' })).join('; ')).toMatch(/not an object with labels and series/);
    expect(faults(chart({ data: '$data.room_stats.series' })).join('; ')).toMatch(/not an object with labels and series/);
  });

  it('refuses data that is not a $data path, and a chart with no data at all', () => {
    expect(faults(chart({ data: '$flow.choose' })).join('; ')).toMatch(/not a \$data path/);
    expect(faults(chart({ data: '$item.series' })).join('; ')).toMatch(/not a \$data path/);
    expect(faults(node({ c: 'ss-chart', caption: 'chart.caption' })).join('; ')).toMatch(/not a \$data path/);
  });

  it('a bound summary has to resolve too', () => {
    expect(faults(chart({ summary: '$data.room_stats.summary' })).join('; ')).toMatch(/does not resolve/);
    expect(faults(chart({ summary: '$data.room_stats.labels' }))).toEqual([]);
  });
});

describe('I4 copy keys: the caption, the category and a summary key must exist, and their tokens must be filled', () => {
  const copy = copyOf({
    'chart.caption': { text: 'Rooms by week' },
    'chart.summary': { text: 'Week 2 was the busiest.' },
    'chart.category': { text: 'Week' },
    'chart.caption.n': { text: 'Rooms in ⟦N1⟧ weeks', params: ['total'] },
  });
  const refs = (n: ScreenNode): string[] => checkTextRefs(planOf([n]), copy).errors.map((e) => e.detail);

  it('accepts keys that exist', () => {
    expect(refs(chart({ summary: 'chart.summary', category: 'chart.category' }))).toEqual([]);
    expect(refs(chart({ summary: '$data.room_stats.summary' }))).toEqual([]); // bound text is allowed in the summary
  });

  it('refuses a caption, a category or a summary key that is not in the table', () => {
    expect(refs(chart({ caption: 'chart.no_such' })).join('; ')).toMatch(/copy key is not in the table/);
    expect(refs(chart({ category: 'chart.no_such' })).join('; ')).toMatch(/copy key is not in the table/);
    expect(refs(chart({ summary: 'chart.no_such' })).join('; ')).toMatch(/copy key is not in the table/);
  });

  it('refuses a sentence where a key belongs', () => {
    expect(refs(chart({ caption: 'Rooms by week' })).join('; ')).toMatch(/not a copy key/);
    expect(refs(chart({ summary: 'Week 2 was busiest.' })).join('; ')).toMatch(/not a copy key/);
  });

  it('a token in the caption needs its params binding, and a params binding the copy never renders is refused', () => {
    expect(refs(chart({ caption: 'chart.caption.n' })).join('; ')).toMatch(/token N1 has no params binding/);
    expect(refs(chart({ caption: 'chart.caption.n', params: { N1: '$data.count_rooms.total' } }))).toEqual([]);
    expect(refs(chart({ params: { N1: '$data.count_rooms.total' } })).join('; ')).toMatch(/never renders/);
  });
});

describe('I6 and I8: the data a chart is bound to counts as shown', () => {
  it('shownFields names the leaf of the chart data', () => {
    expect([...shownFields(planOf([chart()]))]).toContain('room_stats');
  });

  it('a plan with no chart does not show it (negative)', () => {
    expect([...shownFields(planOf([h1]))]).not.toContain('room_stats');
  });
});

describe('render: the bound data reaches the element unchanged; the words come from copy keys', () => {
  const file = {
    meta: { locale: 'en-IN', version: 1 },
    'step.room.title': { text: 'Rooms taken' },
    'chart.caption': { text: 'Rooms taken by week' },
    'chart.summary': { text: 'Week 2 was the busiest.' },
    'chart.category': { text: 'Week' },
  } as unknown as CopyTableFile;
  const built = buildCopyTable(file);
  if (!built.ok) throw new Error('fixture table must build');

  const envWith = (data: Record<string, JsonValue>): RenderEnv => {
    const store = createDataStore();
    for (const [k, v] of Object.entries(data)) store.put(k as never, v);
    return { copy: built.table, glossary, locale: 'en-IN', data: store, currencyOf: () => undefined };
  };
  const render = (plan: ScreenPlan, env: RenderEnv): Tree => {
    const r = renderPlan(plan, env);
    if (!r.ok) throw new Error(r.errors.map((e) => e.detail).join('; '));
    return r.value;
  };
  const errors = (plan: ScreenPlan, env: RenderEnv): string[] => {
    const r = renderPlan(plan, env);
    return r.ok ? [] : r.errors.map((e) => e.detail);
  };
  const chartTree = (t: Tree): Tree | undefined => (t.children ?? []).find((c) => c.tag === 'ss-chart');

  it('draws one ss-chart with the resolved caption, summary and category, and the data as a property', () => {
    const tree = render(planOf([h1, chart({ summary: 'chart.summary', category: 'chart.category' })]), envWith({ room_stats: CHART }));
    const el = chartTree(tree);
    expect(el?.attrs).toEqual({ caption: 'Rooms taken by week', summary: 'Week 2 was the busiest.', category: 'Week' });
    expect(el?.props?.['data']).toEqual(CHART); // the table text is made from exactly this
  });

  it('a summary bound to data is the data text, and a missing one leaves the element to write its own sentence', () => {
    const bound = render(planOf([h1, chart({ summary: '$data.room_stats.summary' })]), envWith({ room_stats: { ...CHART, summary: 'From the data.' } }));
    expect(chartTree(bound)?.attrs['summary']).toBe('From the data.');
    const none = render(planOf([h1, chart()]), envWith({ room_stats: CHART }));
    expect(chartTree(none)?.attrs).toEqual({ caption: 'Rooms taken by week' });
  });

  it('fails closed: no data, an unknown caption key, or a caption written as text', () => {
    const plan = (over: Record<string, unknown>): ScreenPlan => planOf([h1, chart(over)]);
    expect(errors(plan({}), envWith({})).length).toBeGreaterThan(0);
    expect(errors(plan({ caption: 'chart.no_such' }), envWith({ room_stats: CHART })).length).toBeGreaterThan(0);
    expect(errors(plan({ caption: '$data.room_stats.title' }), envWith({ room_stats: { ...CHART, title: 'x' } })).length).toBeGreaterThan(0);
  });

  it('property: whatever the data is, it reaches the element as the same value and no attribute carries a value of it', () => {
    fc.assert(
      fc.property(fc.jsonValue(), (value) => {
        const tree = render(planOf([h1, chart()]), envWith({ room_stats: value as JsonValue }));
        const el = chartTree(tree);
        expect(el?.props?.['data']).toEqual(value);
        expect(Object.keys(el?.attrs ?? {})).toEqual(['caption']);
      }),
      { numRuns: 100 },
    );
  });
});
