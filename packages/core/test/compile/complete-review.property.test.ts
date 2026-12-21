/** PR-13 (I8): the review shows every reviewDetails field and every price field (no hidden fee). */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { checkCompleteReview } from '../../src/compile/invariants/complete-review';
import { priceFieldsOf } from '../../src/compile/schema-path';
import type { ActionSchema, JsonValue } from '../../src/types';
import { copyOf, node, planOf } from './fixtures';

// get_room_details output (api-contracts §10C) with the price fields marked as I8 requires.
const price = { type: 'integer', 'x-ss-kind': 'price' } as const;
const outputSchema: ActionSchema = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    name: { type: 'string' },
    roomCost: price,
    cleaningFee: price,
    taxes: price,
    total: price,
    cancellationTerm: { type: 'string' },
  },
};
const REVIEW_KEYS = ['room', 'checkIn', 'nights', 'guests', 'roomCost', 'cleaningFee', 'total', 'cancellation'] as const;
const aliases = { room: 'name', cancellation: 'cancellationTerm' };
const field = (k: string): string => aliases[k as keyof typeof aliases] ?? k;

const arbQuote = fc
  .record({
    roomCost: fc.integer({ min: 1, max: 99999 }),
    cleaningFee: fc.option(fc.integer({ min: 0, max: 5000 }), { nil: undefined }),
    taxes: fc.option(fc.integer({ min: 0, max: 5000 }), { nil: undefined }),
    total: fc.integer({ min: 1, max: 99999 }),
  })
  .map((q) => Object.fromEntries(Object.entries(q).filter(([, v]) => v !== undefined)) as { [k: string]: JsonValue });

/** The review a correct simplifier builds: one line per required field, rendered through copy. */
function reviewPlan(required: readonly string[], omit: readonly string[] = []) {
  const lines = required.filter((f) => !omit.includes(f));
  const copy = copyOf(Object.fromEntries(lines.map((f) => [`review.${f}`, { text: `${f}: ⟦N1⟧`, params: [f] }])));
  const nodes = lines.map((f) => node({ c: 'ss-text-block', text: `review.${f}`, params: { N1: `$data.get_room_details.${f}` } }));
  return { plan: planOf(nodes, { step: 'review' }), copy };
}

describe('I8 complete review: positive', () => {
  it('a review with every reviewDetails and price field passes', () => {
    fc.assert(
      fc.property(arbQuote, fc.subarray([...REVIEW_KEYS]), (quote, details) => {
        const priceFields = priceFieldsOf(outputSchema, quote);
        const required = [...new Set([...details.map(field), ...priceFields])];
        const { plan, copy } = reviewPlan(required);
        return checkCompleteReview(plan, { reviewDetails: details, priceFields, aliases, copy }).ok;
      }),
      { numRuns: 1000 },
    );
  });

  it('a fee the quote does not carry is not owed', () => {
    expect(priceFieldsOf(outputSchema, { roomCost: 100, total: 100 }).sort()).toEqual(['roomCost', 'total']);
    expect(priceFieldsOf(outputSchema).sort()).toEqual(['cleaningFee', 'roomCost', 'taxes', 'total']);
  });
});

describe('I8 complete review: negative (a dropped line must fail)', () => {
  // Room cost, cleaning fee, total, cancellation: the four lines the brief names.
  const LINES = ['roomCost', 'cleaningFee', 'total', 'cancellation'] as const;

  it.each(LINES)('dropping %s fails', (dropped) => {
    fc.assert(
      fc.property(arbQuote.map((q) => ({ ...q, cleaningFee: q['cleaningFee'] ?? 150 })), (quote) => {
        const priceFields = priceFieldsOf(outputSchema, quote);
        const required = [...new Set([...REVIEW_KEYS.map(field), ...priceFields])];
        const { plan, copy } = reviewPlan(required, [field(dropped)]);
        const r = checkCompleteReview(plan, { reviewDetails: [...REVIEW_KEYS], priceFields, aliases, copy });
        return !r.ok && r.errors.some((e) => e.detail === `I8: review is missing ${field(dropped)}`);
      }),
      { numRuns: 200 },
    );
  });

  it('dropping any one required field fails', () => {
    fc.assert(
      fc.property(arbQuote, fc.nat(), (quote, pick) => {
        const priceFields = priceFieldsOf(outputSchema, quote);
        const required = [...new Set([...REVIEW_KEYS.map(field), ...priceFields])];
        const drop = required[pick % required.length] as string;
        const { plan, copy } = reviewPlan(required, [drop]);
        return !checkCompleteReview(plan, { reviewDetails: [...REVIEW_KEYS], priceFields, aliases, copy }).ok;
      }),
      { numRuns: 500 },
    );
  });

  it('a fee listed only under More details does not satisfy a review', () => {
    const { plan, copy } = reviewPlan(['total']);
    const hidden = { ...plan, moreDetails: ['quote.cleaningFee'] };
    expect(checkCompleteReview(hidden, { reviewDetails: ['total'], priceFields: ['total', 'cleaningFee'], copy }).ok).toBe(false);
  });

  it('a price bound but never rendered by its copy does not count', () => {
    const copy = copyOf({ 'review.total': { text: 'Total' } }); // no token: value never shown
    const plan = planOf([node({ c: 'ss-text-block', text: 'review.total', params: { N1: '$data.q.total' } })]);
    expect(checkCompleteReview(plan, { reviewDetails: [], priceFields: ['total'] }).ok).toBe(true);
    expect(checkCompleteReview(plan, { reviewDetails: [], priceFields: ['total'], copy }).ok).toBe(false);
  });

  it('an empty review fails when anything is owed, and an unaliased key fails loudly', () => {
    expect(checkCompleteReview(planOf([]), { reviewDetails: ['total'], priceFields: [] }).ok).toBe(false);
    const { plan, copy } = reviewPlan(['cancellationTerm']);
    expect(checkCompleteReview(plan, { reviewDetails: ['cancellation'], priceFields: [], copy }).ok).toBe(false);
    expect(checkCompleteReview(plan, { reviewDetails: ['cancellation'], priceFields: [], aliases, copy }).ok).toBe(true);
  });
});

// The real catalog shape: one `ss-review` node, lines in groups (catalog.schema.json 0.2.0).
describe('I8 with ss-review lines (catalog 0.2.0)', () => {
  const kindOf = (f: string): 'price' | 'total' | 'text' => (f === 'total' ? 'total' : f === 'roomCost' || f === 'cleaningFee' || f === 'taxes' ? 'price' : 'text');
  const review = (fields: readonly string[], groupSize = 3) => {
    const groups = [];
    for (let i = 0; i < fields.length; i += groupSize) {
      const lines = fields.slice(i, i + groupSize).map((f) => ({ term: `review.${f}`, value: `$data.get_room_details.${f}`, kind: kindOf(f) }));
      groups.push({ id: `g${i}`, lines });
    }
    return planOf(groups.length === 0 ? [] : [node({ c: 'ss-review', text: 'review.title', groups })], { step: 'review' });
  };
  const required = ['name', 'checkIn', 'roomCost', 'cleaningFee', 'total', 'cancellationTerm'];
  const ctx = { reviewDetails: ['room', 'checkIn', 'roomCost', 'cleaningFee', 'total', 'cancellation'], priceFields: ['roomCost', 'cleaningFee', 'total'], aliases };

  it('passes when every owed line is in a review group, however the groups split', () => {
    fc.assert(fc.property(fc.integer({ min: 1, max: 6 }), (size) => checkCompleteReview(review(required, size), ctx).ok));
  });

  it.each(required)('fails when the %s line is dropped from the groups', (dropped) => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 6 }), (size) => {
        const r = checkCompleteReview(review(required.filter((f) => f !== dropped), size), ctx);
        return !r.ok && r.errors.some((e) => e.detail === `I8: review is missing ${dropped}`);
      }),
    );
  });

  it('a line whose value is a literal copy key shows no data field, so it does not count', () => {
    const lines = [{ term: 'review.total', value: 'review.total.value', kind: 'total' }];
    const plan = planOf([node({ c: 'ss-review', text: 'review.title', groups: [{ id: 'g', lines }] })], { step: 'review' });
    expect(checkCompleteReview(plan, { reviewDetails: [], priceFields: ['total'] }).ok).toBe(false);
  });
});
