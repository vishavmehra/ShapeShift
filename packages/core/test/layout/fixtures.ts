// Shared fixtures and generators for the layout tests. Test-only.
import fc from 'fast-check';
import type { CatalogView, ChoiceSpec, FieldSpec, StepSpec } from '../../src/layout/spec';
import type { ComponentName, CopyKey, Derived, NeedsMap, NeedsProfile, PresetId } from '../../src/types';
import { derive } from '../../src/derive/derive';

export const key = (s: string): CopyKey => s as CopyKey;

export const ALL_COMPONENTS: readonly ComponentName[] = [
  'ss-heading',
  'ss-button',
  'ss-text',
  'ss-stepper',
  'ss-date',
  'ss-choice-cards',
  'ss-choice-list',
  'ss-more-details',
];

export const catalogOf = (...components: ComponentName[]): CatalogView => ({
  version: '0.3.0',
  major: '0',
  components: new Set(components),
});

export const FULL_CATALOG = catalogOf(...ALL_COMPONENTS);

const choice = (n: number, more = true): ChoiceSpec => ({
  itemsFrom: '$data.search_rooms.rooms',
  card: { title: '$item.name', lines: [key('step.room.card.price')], button: key('action.choose.label') },
  row: { value: '$item.id', label: '$item.name' },
  n,
  ...(more ? { more: key('step.room.more') } : {}),
});

export function field(i: number, kind: FieldSpec['kind'], n = 3): FieldSpec {
  return {
    name: `f${i}`,
    kind,
    label: key(`field.f${i}.label`),
    ...(kind === 'choice' ? { action: '$flow.choose' as const, choice: choice(n) } : {}),
  };
}

export function stepOf(fields: readonly FieldSpec[]): StepSpec {
  return {
    step: 'room',
    title: key('step.room.title'),
    fields,
    submit: { label: key('action.continue.label'), action: '$flow.continue' },
    advance: { label: key('action.next.label'), action: '$flow.next' },
  };
}

export const KINDS: readonly FieldSpec['kind'][] = ['text', 'number', 'date', 'choice'];

export const stepArb = (maxFields = 10): fc.Arbitrary<StepSpec> =>
  fc
    .array(fc.record({ kind: fc.constantFrom(...KINDS), n: fc.integer({ min: 1, max: 12 }) }), { maxLength: maxFields })
    .map((fs) => stepOf(fs.map((f, i) => field(i, f.kind, f.n))));

/** Derived from a profile with a chosen preset and pointer ability. */
export function derivedFor(preset: PresetId | undefined, b: number, errorRate = 0.04, a = 200): Derived {
  const needs: NeedsMap = { 'motor.pointer': { value: { a, b, errorRate }, src: 'measured' } };
  const p: NeedsProfile = { v: 1, needs, updated: '2027-01-02', ...(preset === undefined ? {} : { preset }) };
  return derive(p);
}

export const viewportArb = fc.integer({ min: 300, max: 2400 });
