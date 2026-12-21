// The compile pipeline composes validate + I1/I2/I3/I4-refs/I6/I7/I8 and collects every violation.
import { describe, expect, it } from 'vitest';
import { checkPlan } from '../../src/compile/check-plan';
import type { PlanContext } from '../../src/compile/check-plan';
import { D34_ROUTE } from '../../src/compile/invariants/commitment';
import type { FlowStep, ScreenPlan } from '../../src/types';
import { actionMap, contract, copyOf, node, planOf } from './fixtures';
import { validators } from './schemas';

const search = contract('search_rooms', 'read', { type: 'object', properties: {} }, {
  type: 'object',
  properties: { name: { type: 'string' }, price: { type: 'number' } },
});
const copy = copyOf({
  'step.title': { text: 'Choose a room' },
  'step.field': { text: 'Value ⟦N1⟧', params: ['N1'] },
  'action.search_rooms.label': { text: 'Search rooms', boundTo: 'search_rooms' },
});
const step: FlowStep = { id: 'choose_room', kind: 'read', action: 'search_rooms', next: 'review' };
const ctx: PlanContext = {
  catalog: new Set(['ss-button', 'ss-heading']),
  bindings: { actions: actionMap(search), intents: new Set<string>(), targets: new Map() },
  commitment: { step, routeOf: D34_ROUTE },
  copy,
  originalFields: [],
};
const good = planOf([node({ c: 'ss-button', label: 'action.search_rooms.label', bind: { action: '$flow.search_rooms' } })]);
const run = (plan: unknown, over: Partial<PlanContext> = {}) => checkPlan(plan, validators.plan, { ...ctx, ...over });

describe('checkPlan', () => {
  it('passes a clean plan and returns it', () => {
    const r = run(good);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value).toBe(good);
  });

  it('stops at the schema when the shape is wrong, so no invariant sees junk', () => {
    const r = run({ ...good, surprise: 1 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.every((e) => !/^I\d/.test(e.detail))).toBe(true);
  });

  it('collects violations from several invariants in one run', () => {
    const bad = planOf([
      node({ c: 'ss-button', label: 'missing.key', bind: { action: '$flow.search_rooms' } }), // I4 ref
      node({ c: 'ss-status' }), // I1: valid in the schema, absent from this context's catalog
    ]);
    const r = run(bad);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      const ids = new Set(r.errors.map((e) => e.detail.slice(0, 2)));
      expect(ids.has('I1')).toBe(true);
      expect(ids.has('I4')).toBe(true);
    }
  });

  it('a review step with no review context fails closed (I8)', () => {
    const review: FlowStep = { id: 'review', kind: 'review', for: 'search_rooms', next: 'commit' };
    const r = run({ ...good, step: 'review' }, { commitment: { step: review, routeOf: D34_ROUTE } });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.some((e) => e.detail === 'I8: review step has no review context')).toBe(true);
  });

  it('a page of a split step is judged with its siblings, and alone it fails (D-64)', () => {
    const field = (f: string) => node({ c: 'ss-heading', level: 2, text: 'step.field', params: { N1: `$data.search_rooms.${f}` } });
    const page = (index: number, f: string): ScreenPlan => planOf([field(f)], { page: { index, count: 2 } });
    const [a, b] = [page(0, 'name'), page(1, 'price')];
    const over = { originalFields: ['name', 'price'] };
    const first = run(a, { ...over, pages: [a, b] });
    expect(first.ok ? [] : first.errors.map((e) => e.detail)).toEqual([]);
    expect(run(a, over).ok).toBe(false);
    expect(run(a, { ...over, pages: [a] }).ok).toBe(false);
  });
});
