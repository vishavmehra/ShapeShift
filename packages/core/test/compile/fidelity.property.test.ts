/** PR-10 at plan level (I4): text is a copy key; keys exist; params match the copy's tokens. */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { checkTextRefs, checkWording } from '../../src/compile/invariants/fidelity';
import { glossary } from '../text/glossary';
import { copyOf, node, planOf } from './fixtures';
import type { NodeSpec } from './fixtures';

const copy = copyOf({
  'step.room.title': { text: 'Rooms free: ⟦N1⟧', params: ['count'] },
  'step.dates.title': { text: 'When do you arrive?' },
  'review.cancellation': { text: 'Cancellation: ⟦T1⟧ from ⟦D1⟧', params: ['term', 'from'] },
  'step.room.card.price': { text: '⟦N1⟧ a night', params: ['pricePerNight'] },
  'action.choose.label': { text: 'Choose', boundTo: 'choose' },
});

const GOOD: NodeSpec[] = [
  { c: 'ss-heading', level: 1, text: 'step.room.title', params: { N1: '$data.search_rooms.count' } },
  { c: 'ss-heading', level: 1, text: 'step.dates.title' },
  { c: 'ss-text-block', text: 'review.cancellation', params: { T1: '$data.d.term', D1: '$data.d.from' } },
  { c: 'ss-choice-cards', items_from: '$data.search_rooms.rooms',
    item: { title: '$item.name', lines: ['step.room.card.price'], button: 'action.choose.label' } },
];
const BAD: [string, NodeSpec][] = [
  ['literal text', { c: 'ss-heading', level: 1, text: 'Choose a room' }],
  ['a one-word literal that is not a key', { c: 'ss-heading', level: 1, text: 'welcome' }],
  ['key missing from the table', { c: 'ss-heading', level: 1, text: 'step.unknown.title' }],
  ['text that is a binding path', { c: 'ss-heading', level: 1, text: '$data.x.name' }],
  ['token without a params binding', { c: 'ss-heading', level: 1, text: 'step.room.title' }],
  ['params for a token the copy never renders', { c: 'ss-heading', level: 1, text: 'step.dates.title', params: { N1: '$data.x.n' } }],
  ['wrong token id in params', { c: 'ss-heading', level: 1, text: 'step.room.title', params: { N2: '$data.x.n' } }],
  ['one of two tokens bound', { c: 'ss-text-block', text: 'review.cancellation', params: { T1: '$data.d.term' } }],
  ['item line key missing', { c: 'ss-choice-cards', items_from: '$data.a.b', item: { title: '$item.n', lines: ['nope.line'], button: 'action.choose.label' } }],
  ['item button is a literal', { c: 'ss-choice-cards', items_from: '$data.a.b', item: { title: '$item.n', lines: [], button: 'Choose' } }],
];

describe('I4 text refs', () => {
  it('passes any mix of well-formed text nodes', () => {
    fc.assert(
      fc.property(fc.array(fc.constantFrom(...GOOD), { minLength: 1, maxLength: 8 }), (specs) =>
        checkTextRefs(planOf(specs.map(node)), copy).ok,
      ),
    );
  });

  it.each(BAD)('fails on %s', (_n, spec) => {
    const r = checkTextRefs(planOf([node(spec)]), copy);
    expect(r.ok).toBe(false);
    expect(r.errors.every((e) => e.detail.startsWith('I4:'))).toBe(true);
  });

  it('a bad node among good ones always fails', () => {
    fc.assert(
      fc.property(fc.array(fc.constantFrom(...GOOD), { maxLength: 5 }), fc.constantFrom(...BAD), fc.nat(), (good, [, bad], at) => {
        const list = good.map(node);
        list.splice(at % (list.length + 1), 0, node(bad));
        return !checkTextRefs(planOf(list), copy).ok;
      }),
    );
  });

  it('never echoes the literal text in the error', () => {
    const r = checkTextRefs(planOf([node({ c: 'ss-heading', level: 1, text: 'Book for 1 rupee' })]), copy);
    expect(JSON.stringify(r.errors)).not.toContain('rupee');
  });
});

describe('I4 reworded copy', () => {
  it('passes a rewording that keeps the tokens and fails one that changes a price', () => {
    expect(checkWording('Total ⟦N1⟧ now', 'Pay ⟦N1⟧ today', glossary).ok).toBe(true);
    const bad = checkWording('Total ⟦N1⟧ now', 'Pay 100 today', glossary);
    expect(bad.ok).toBe(false);
    expect(bad.errors.map((e) => e.detail)).toEqual(expect.arrayContaining(['I4: reworded copy: tokens']));
  });
});

describe('I4 text refs: catalog 0.2.0 shapes', () => {
  const c2 = copyOf({
    'review.title': { text: 'Check your booking' },
    'review.total': { text: 'Total' },
    'review.total.value': { text: '⟦N1⟧', params: ['total'] },
    'step.dates.label': { text: 'Arrival day' },
    'action.change.label': { text: 'Change', boundTo: 'change' },
  });
  const review = (lines: unknown[], over: Record<string, unknown> = {}): NodeSpec => ({
    c: 'ss-review', text: 'review.title', groups: [{ id: 'g', lines }], ...over,
  });

  it('accepts review lines with a data binding, a copy-key value (token bound by params) and a Change label', () => {
    const lines = [{ term: 'review.total', value: '$data.q.total' }, { term: 'review.total', value: 'review.total.value' }];
    const spec = review(lines, { params: { N1: '$data.q.total' } });
    expect(checkTextRefs(planOf([node(spec)]), c2).ok).toBe(true);
    // A group name is a copy key too (D-95): it must exist.
    const named = { ...spec, groups: [{ id: 'g', label: 'step.dates.label', lines }] };
    expect(checkTextRefs(planOf([node(named)]), c2).ok).toBe(true);
    expect(checkTextRefs(planOf([node({ ...named, groups: [{ id: 'g', label: 'step.ghost.label', lines }] })]), c2).ok).toBe(false);
    expect(checkTextRefs(planOf([node({ ...named, groups: [{ id: 'g', label: 'Guest details', lines }] })]), c2).ok).toBe(false);
    const withChange = { ...spec, groups: [{ id: 'g', lines, change: { label: 'action.change.label', action: '$flow.change' } }] };
    expect(checkTextRefs(planOf([node(withChange)]), c2).ok).toBe(true);
  });

  const bad: [string, NodeSpec][] = [
    ['a literal review term', review([{ term: 'Total', value: '$data.q.total' }])],
    ['a literal review value', review([{ term: 'review.total', value: 'Nine thousand rupees' }])],
    ['a review term that is a binding', review([{ term: '$data.q.total', value: '$data.q.total' }])],
    ['a review value token with no params binding', review([{ term: 'review.total', value: 'review.total.value' }])],
    ['a literal input label', { c: 'ss-date', label: 'Arrival day', bind: { field: 'checkIn' } }],
    ['a literal legend', { c: 'ss-choice-list', legend: 'Pick a size', bind: { field: 'size' }, options: [] }],
    ['a literal hint', { c: 'ss-text', label: 'step.dates.label', hint: 'We never share this', bind: { field: 'x' } }],
    ['a fixed option with a literal label', { c: 'ss-choice-list', legend: 'step.dates.label', bind: { field: 'size' }, options: [{ value: 'a', label: 'Single room' }] }],
    ['a Change button with a literal label', review([{ term: 'review.total', value: '$data.q.total' }], { groups: [{ id: 'g', lines: [{ term: 'review.total', value: '$data.q.total' }], change: { label: 'Change', action: '$flow.change' } }] })],
    ['a list row label that is a sentence', { c: 'ss-choice-list', legend: 'step.dates.label', bind: { field: 'room' }, items_from: '$data.a.b', item: { value: '$item.id', label: 'Best room' } }],
  ];
  it.each(bad)('fails on %s', (_n, spec) => {
    expect(checkTextRefs(planOf([node(spec)]), c2).ok).toBe(false);
  });

  it('allows data text in ss-text-block only', () => {
    expect(checkTextRefs(planOf([node({ c: 'ss-text-block', text: '$data.get_room_details.description' })]), c2).ok).toBe(true);
    expect(checkTextRefs(planOf([node({ c: 'ss-heading', level: 1, text: '$data.x.y' })]), c2).ok).toBe(false);
  });
});
