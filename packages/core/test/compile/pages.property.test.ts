/**
 * D-64: a step the solver splits into pages. I6 and I8 hold across the pages of the step, not
 * per page; I3 lets a commit control fire from the last page only. Positive and negative.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { checkCommitment, D34_ROUTE } from '../../src/compile/invariants/commitment';
import { checkCompleteReview } from '../../src/compile/invariants/complete-review';
import { checkParity } from '../../src/compile/invariants/parity';
import { pageSetFaults } from '../../src/compile/pages';
import type { FlowStep, ScreenPlan } from '../../src/types';
import { actionMap, contract, node, planOf } from './fixtures';
import type { NodeSpec } from './fixtures';

const FIELDS = ['name', 'pricePerNight', 'maxGuests', 'floor', 'stepFree', 'shower'];
const shown = (f: string): NodeSpec => ({ c: 'ss-text-block', text: `step.${f}`, params: { N1: `$data.d.${f}` } });
const more: NodeSpec = { c: 'ss-more-details', text: 'step.more', count: '$hidden.count' };

/** Cuts `fields` into `count` pages by `cut`; field i goes to page `cut[i] % count`. */
function paged(fields: readonly string[], count: number, cut: readonly number[], hidden: readonly string[] = []): ScreenPlan[] {
  return Array.from({ length: count }, (_, index) => {
    const mine = fields.filter((_f, i) => (cut[i] ?? 0) % count === index);
    const hide = index === 0 ? hidden : [];
    return planOf([...mine.map(shown), ...(hide.length > 0 ? [more] : [])].map(node), {
      page: { index, count },
      moreDetails: hide.map((f) => `d.${f}`),
    });
  });
}
const arbCut = fc.array(fc.nat(), { minLength: FIELDS.length, maxLength: FIELDS.length });
const arbCount = fc.integer({ min: 2, max: 4 });

describe('I6 across the pages of a split step', () => {
  it('positive: fields spread over any pages, hidden details counted, pass as a set', () => {
    fc.assert(
      fc.property(arbCount, arbCut, fc.integer({ min: 0, max: 2 }), (count, cut, nHidden) => {
        const hidden = FIELDS.slice(0, nHidden);
        const pages = paged(FIELDS.filter((f) => !hidden.includes(f)), count, cut, hidden);
        return checkParity(pages, { originalFields: FIELDS }).ok;
      }),
      { numRuns: 500 },
    );
  });

  it('negative: any one page alone is rejected (its fields are not the whole step)', () => {
    fc.assert(
      fc.property(arbCount, arbCut, fc.nat(), (count, cut, pick) => {
        const pages = paged(FIELDS, count, cut);
        const one = pages[pick % count] as ScreenPlan;
        return !checkParity(one, { originalFields: FIELDS }).ok && !checkParity([one], { originalFields: FIELDS }).ok;
      }),
    );
  });

  it('negative: a missing page fails, even if every other page is fine', () => {
    fc.assert(
      fc.property(arbCount, arbCut, fc.nat(), (count, cut, pick) => {
        const pages = paged(FIELDS, count, cut);
        const kept = pages.filter((_p, i) => i !== pick % count);
        return !checkParity(kept, { originalFields: FIELDS }).ok;
      }),
    );
  });

  it('negative: a field dropped from every page fails and is named', () => {
    fc.assert(
      fc.property(arbCount, arbCut, fc.nat(), (count, cut, pick) => {
        const dropped = FIELDS[pick % FIELDS.length] as string;
        const pages = paged(FIELDS.filter((f) => f !== dropped), count, cut);
        const r = checkParity(pages, { originalFields: FIELDS });
        return !r.ok && r.errors.some((e) => e.detail === `I6: field ${dropped} is neither shown nor under More details`);
      }),
    );
  });

  it('negative: a page that lists hidden details without rendering their count fails', () => {
    const pages = paged(FIELDS.slice(1), 2, [0, 1, 0, 1, 0, 1], ['name']);
    const bare = pages.map((p, i) => (i === 0 ? { ...p, nodes: p.nodes.filter((n) => n.c !== 'ss-more-details') } : p));
    expect(checkParity(pages, { originalFields: FIELDS }).ok).toBe(true);
    expect(checkParity(bare, { originalFields: FIELDS }).errors[0]?.detail).toBe('I6: page 0: hidden details exist but their count is not rendered');
  });

  it('negative: a broken page set fails by rule', () => {
    const [a, b] = paged(FIELDS, 2, [0, 1, 0, 1, 0, 1]) as [ScreenPlan, ScreenPlan];
    const dup = { ...b, page: { index: 0, count: 2 } };
    expect(pageSetFaults([a, dup])).toContain('page 1 is missing');
    expect(pageSetFaults([a, { ...b, page: { index: 1, count: 3 } }])).toContain('page count differs from the pages given');
    expect(pageSetFaults([a, { ...b, step: 'other' }])).toContain('pages belong to different steps');
    expect(pageSetFaults([a, { ...b, page: undefined } as unknown as ScreenPlan])).toContain('split step mixes pages and whole plans');
    expect(pageSetFaults([planOf([]), planOf([])])).toContain('several plans, none of them a page');
    expect(pageSetFaults([])).toContain('no plan given');
    expect(pageSetFaults([a, b])).toEqual([]);
  });
});

describe('I8 across the pages of a split review', () => {
  const lines = ['roomCost', 'cleaningFee', 'taxes', 'total', 'cancellationTerm'];
  const ctx = { reviewDetails: ['total', 'cancellation'], priceFields: ['roomCost', 'cleaningFee', 'taxes'], aliases: { cancellation: 'cancellationTerm' } };
  const review = (fields: readonly string[], count: number, cut: readonly number[]) =>
    Array.from({ length: count }, (_, index) =>
      planOf(
        fields.filter((_f, i) => (cut[i] ?? 0) % count === index).map((f) => node({ c: 'ss-text-block', text: `review.${f}`, params: { N1: `$data.q.${f}` } })),
        { step: 'review', page: { index, count } },
      ),
    );
  const cut = fc.array(fc.nat(), { minLength: lines.length, maxLength: lines.length });

  it('positive: every owed line somewhere in the pages passes', () => {
    fc.assert(fc.property(arbCount, cut, (count, c) => checkCompleteReview(review(lines, count, c), ctx).ok));
  });

  it('negative: a fee dropped from every page fails (the cleaning fee cannot hide on page 2)', () => {
    fc.assert(
      fc.property(arbCount, cut, fc.constantFrom(...lines), (count, c, dropped) => {
        const r = checkCompleteReview(review(lines.filter((l) => l !== dropped), count, c), ctx);
        return !r.ok && r.errors.some((e) => e.detail === `I8: review is missing ${dropped}`);
      }),
    );
  });

  it('negative: a review page set with a page missing fails, and one page alone fails', () => {
    fc.assert(
      fc.property(arbCount, cut, fc.nat(), (count, c, pick) => {
        const pages = review(lines, count, c);
        const kept = pages.filter((_p, i) => i !== pick % count);
        return !checkCompleteReview(kept, ctx).ok && !checkCompleteReview(pages[0] as ScreenPlan, ctx).ok;
      }),
    );
  });
});

describe('I3 on a split step', () => {
  const book = contract('book_room', 'irreversible');
  const review: FlowStep = { id: 'review', kind: 'review', for: 'book_room', next: 'commit' };
  const ctx = { actions: actionMap(book), step: review, routeOf: D34_ROUTE };
  const bookNode = node({ c: 'ss-button', label: 'action.book_room.label', bind: { action: '$flow.book_room' } });
  const page = (index: number, count: number) => planOf([bookNode], { step: 'review', page: { index, count } });

  it('positive: the commit control on the last page passes, and on an unsplit step', () => {
    expect(checkCommitment(page(1, 2), ctx).ok).toBe(true);
    expect(checkCommitment(page(2, 3), ctx).ok).toBe(true);
    expect(checkCommitment(planOf([bookNode], { step: 'review' }), ctx).ok).toBe(true);
  });

  it('negative: the commit control on any earlier page fails, for write and irreversible alike', () => {
    fc.assert(
      fc.property(arbCount, fc.nat(), (count, pick) => {
        const index = pick % (count - 1); // any page but the last
        const r = checkCommitment(page(index, count), ctx);
        return !r.ok && r.errors.some((e) => e.detail.includes('before the last page'));
      }),
    );
    const hold: FlowStep = { id: 'hold', kind: 'write', action: 'hold_room', next: 'review' };
    const holdCtx = { actions: actionMap(contract('hold_room', 'write')), step: hold, routeOf: D34_ROUTE };
    const holdNode = node({ c: 'ss-button', label: 'action.hold_room.label', bind: { action: '$flow.hold_room' } });
    expect(checkCommitment(planOf([holdNode], { step: 'hold', page: { index: 0, count: 2 } }), holdCtx).ok).toBe(false);
    expect(checkCommitment(planOf([holdNode], { step: 'hold', page: { index: 1, count: 2 } }), holdCtx).ok).toBe(true);
  });

  it('a read or an intent may fire from any page', () => {
    const ctxRead = { actions: actionMap(contract('search_rooms', 'read')), step: review, routeOf: D34_ROUTE };
    const next = planOf([node({ c: 'ss-button', label: 'a.b', bind: { action: '$flow.search_rooms' } })], { step: 'review', page: { index: 0, count: 2 } });
    expect(checkCommitment(next, ctxRead).ok).toBe(true);
  });
});
