// A date field's window (gate blocker): ss-date offers only the years between its `min` and `max`, so a
// field with no bounds offers the current year alone and a 2027 check-in cannot be chosen. A plan holds
// bindings, not dates (catalog.schema.json, I2), so the adapter takes the window from the contract: an
// argument's `x-ss-min` and `x-ss-max` name the output leaf (`get_policies.bookableFrom`) that bounds it.
import { describe, expect, it } from 'vitest';
import { renderPlan } from '../../src/compile/render';
import type { Tree } from '../../src/compile/render';
import { yearOptions } from '../../src/catalog/date-parts';
import { createDataStore } from '../../src/data/store';
import { initialState } from '../../src/flow/state';
import { buildStepSpec } from '../../src/flow/step-spec';
import { deriveFor } from '../../src/shell/modes';
import type { Mode } from '../../src/shell/modes';
import type { ActionContract, FlowStep } from '../../src/types';
import { glossary } from '../text/glossary';
import { hotelActions, hotelGraph } from './hotel';
import { copy, hasCopy, screensFor, spec } from './real-hotel';

type Annotation = Record<string, unknown>;
/** The hotel's contracts with `search_rooms.checkIn` carrying the given annotations (what the hotel would declare). */
function withWindow(annotation: Annotation): readonly ActionContract[] {
  const copyOf = JSON.parse(JSON.stringify(hotelActions)) as ActionContract[];
  const search = copyOf.find((a) => a.name === 'search_rooms');
  const props = (search?.inputSchema as { properties: Record<string, Annotation> }).properties;
  props['checkIn'] = { ...props['checkIn'], ...annotation };
  return copyOf;
}
const WINDOW = { 'x-ss-min': 'get_policies.bookableFrom', 'x-ss-max': 'get_policies.bookableTo' };
const dates = hotelGraph().steps.find((s) => s.id === 'dates') as FlowStep;

const fieldOf = (contracts: readonly ActionContract[]) => {
  const r = buildStepSpec('dates', { graph: hotelGraph(), actions: contracts, copy: spec, hasCopy });
  if (!r.ok) return r.errors.map((e) => e.detail).join('; ');
  if (r.spec.kind === 'review' || r.spec.kind === 'info') return 'not a form';
  return r.spec.fields[0];
};

describe('a date field takes its window from the contract', () => {
  it('the declared output leaves become the field\'s min and max bindings', () => {
    expect(fieldOf(withWindow(WINDOW))).toMatchObject({ name: 'checkIn', kind: 'date', min: '$data.get_policies.bookableFrom', max: '$data.get_policies.bookableTo' });
  });

  it('either end alone is fine, and none leaves the field as it was', () => {
    expect(fieldOf(withWindow({ 'x-ss-max': 'get_policies.bookableTo' }))).toMatchObject({ max: '$data.get_policies.bookableTo' });
    expect(fieldOf(withWindow({ 'x-ss-max': 'get_policies.bookableTo' }))).not.toHaveProperty('min');
    expect(fieldOf(hotelActions)).not.toHaveProperty('min');
  });

  it.each([
    ['an action nobody has', { 'x-ss-min': 'nosuch.bookableFrom' }],
    ['a leaf the action does not return', { 'x-ss-min': 'get_policies.nosuch' }],
    ['a leaf that is not a date', { 'x-ss-min': 'get_policies.checkInFrom' }],
    ['no leaf at all', { 'x-ss-min': 'get_policies' }],
    ['something that is not a path', { 'x-ss-max': 'not a path!' }],
    ['a value that is not text', { 'x-ss-max': 5 }],
  ])('%s is a build error that names the field', (_n, annotation) => {
    expect(fieldOf(withWindow(annotation))).toMatch(/checkIn: x-ss-(min|max) must name a date leaf of an action's output/);
  });
});

// ---- the whole way: contract to plan to the year list the visitor sees -------------------------------------

const MODES: readonly Mode[] = ['lean', 'large-simple', 'one-step'];
describe('the year list covers the window, in every mode', () => {
  for (const mode of MODES) {
    it(`${mode}: every invariant accepts the bound plan, and 2027 is offered`, async () => {
      const r = await screensFor(800, withWindow(WINDOW))(dates, deriveFor(mode), initialState(hotelGraph()));
      if (!r.ok) throw new Error(r.errors.map((e) => e.detail).join('; '));
      const node = r.pages.flatMap((p) => p.nodes).find((n) => n.c === 'ss-date');
      expect(node).toMatchObject({ min: '$data.get_policies.bookableFrom', max: '$data.get_policies.bookableTo' });
      // The hotel's own answer for a visitor on 2026-12-21: bookable from the next day, for 180 days.
      const data = createDataStore();
      data.put('get_policies', { checkInFrom: '14:00', checkOutBy: '11:00', taxesIncluded: true, today: '2026-12-21', bookableFrom: '2026-12-22', bookableTo: '2027-06-19' });
      const drawn = renderPlan(r.pages[0] as never, { copy, glossary, locale: 'en-IN', data, currencyOf: () => undefined });
      if (!drawn.ok) throw new Error(drawn.errors.map((e) => e.detail).join('; '));
      const all = (t: Tree): Tree[] => [t, ...(t.children ?? []).flatMap(all)];
      const date = all(drawn.value).find((t) => t.tag === 'ss-date');
      expect([date?.attrs['min'], date?.attrs['max']]).toEqual(['2026-12-22', '2027-06-19']);
      expect(yearOptions([date?.attrs['min'] ?? null, date?.attrs['max'] ?? null, null, null], 2026)).toEqual([2026, 2027]);
    });
  }
});
