/** PR-12 (I7): a label key's boundTo equals the control's bound action. */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { checkHonestLabels } from '../../src/compile/invariants/honest-labels';
import { copyOf, node, planOf } from './fixtures';
import type { NodeSpec } from './fixtures';

const ACTIONS = ['book_room', 'hold_room', 'release_hold', 'choose', 'back'];
const copy = copyOf({
  ...Object.fromEntries(ACTIONS.map((a) => [`action.${a}.label`, { text: a, boundTo: a }])),
  'nav.plain': { text: 'Plain words' },
  'step.room.title': { text: 'Rooms' },
});
const label = (a: string): string => `action.${a}.label`;
const button = (bound: string, labelOf: string): NodeSpec => ({
  c: 'ss-button', label: label(labelOf), bind: { action: `$flow.${bound}` },
});
const cards = (bound: string, buttonOf: string): NodeSpec => ({
  c: 'ss-choice-cards', bind: { action: `$flow.${bound}`, field: 'room' }, items_from: '$data.s.rooms',
  item: { title: '$item.name', lines: [], button: label(buttonOf) },
});

describe('I7 honest labels: positive', () => {
  it('every control labelled with its own action passes', () => {
    fc.assert(
      fc.property(fc.array(fc.tuple(fc.constantFrom(...ACTIONS), fc.boolean()), { minLength: 1, maxLength: 8 }), (cs) =>
        checkHonestLabels(planOf(cs.map(([a, asCards]) => node(asCards ? cards(a, a) : button(a, a)))), copy).ok,
      ),
      { numRuns: 500 },
    );
  });

  it('plain text keys on headings are fine', () => {
    expect(checkHonestLabels(planOf([node({ c: 'ss-heading', level: 1, text: 'step.room.title' })]), copy).ok).toBe(true);
  });
});

describe('I7 honest labels: negative', () => {
  const pair = fc.tuple(fc.constantFrom(...ACTIONS), fc.constantFrom(...ACTIONS)).filter(([a, b]) => a !== b);

  it('a button whose label belongs to another action fails ("Back" that books)', () => {
    fc.assert(fc.property(pair, ([bound, other]) => !checkHonestLabels(planOf([node(button(bound, other))]), copy).ok));
    expect(checkHonestLabels(planOf([node(button('book_room', 'back'))]), copy).ok).toBe(false);
  });

  it('a repeated item button whose label belongs to another action fails', () => {
    fc.assert(fc.property(pair, ([bound, other]) => !checkHonestLabels(planOf([node(cards(bound, other))]), copy).ok));
  });

  it('a control labelled with a key that has no boundTo fails', () => {
    expect(checkHonestLabels(planOf([node({ c: 'ss-button', label: 'nav.plain', bind: { action: '$flow.back' } })]), copy).ok).toBe(false);
  });

  it('a label key missing from the table fails', () => {
    expect(checkHonestLabels(planOf([node({ c: 'ss-button', label: 'action.ghost.label', bind: { action: '$flow.back' } })]), copy).ok).toBe(false);
  });

  it('an action label used as a heading, or on a button with no binding, fails', () => {
    for (const spec of [
      { c: 'ss-heading', level: 1, text: label('book_room') },
      { c: 'ss-button', label: label('book_room') },
    ] as NodeSpec[]) {
      expect(checkHonestLabels(planOf([node(spec)]), copy).ok).toBe(false);
    }
  });

  it('agrees with the oracle over random controls: ok iff every label equals its binding', () => {
    fc.assert(
      fc.property(fc.array(fc.tuple(fc.constantFrom(...ACTIONS), fc.constantFrom(...ACTIONS)), { minLength: 1, maxLength: 6 }), (cs) => {
        const got = checkHonestLabels(planOf(cs.map(([b, l]) => node(button(b, l)))), copy).ok;
        return got === cs.every(([b, l]) => b === l);
      }),
      { numRuns: 500 },
    );
  });

  it('names the node, not the labels', () => {
    const r = checkHonestLabels(planOf([node(button('book_room', 'back'))]), copy);
    expect(r.errors[0]?.detail).toBe('I7: node 0: label belongs to a different action than its control');
  });
});

describe('I7 review Change controls (catalog 0.2.0)', () => {
  const review = (labelOf: string, action: string): NodeSpec => ({
    c: 'ss-review', text: 'step.room.title',
    groups: [{ id: 'g', lines: [{ term: 'step.room.title', value: '$data.q.total' }], change: { label: label(labelOf), action: `$flow.${action}` } }],
  });

  it('a Change labelled for its own action passes; for another action fails', () => {
    fc.assert(
      fc.property(fc.constantFrom(...ACTIONS), fc.constantFrom(...ACTIONS), (a, b) =>
        checkHonestLabels(planOf([node(review(a, b))]), copy).ok === (a === b),
      ),
    );
  });

  it('an action label used as a review term fails', () => {
    const spec: NodeSpec = { c: 'ss-review', text: 'step.room.title', groups: [{ id: 'g', lines: [{ term: label('book_room'), value: '$data.q.total' }] }] };
    expect(checkHonestLabels(planOf([node(spec)]), copy).ok).toBe(false);
  });

  it('input labels and legends are plain text and must not be action labels', () => {
    expect(checkHonestLabels(planOf([node({ c: 'ss-date', label: 'step.room.title', bind: { field: 'x' } })]), copy).ok).toBe(true);
    expect(checkHonestLabels(planOf([node({ c: 'ss-date', label: label('back'), bind: { field: 'x' } })]), copy).ok).toBe(false);
  });
});
