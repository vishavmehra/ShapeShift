/** PR-11 (I6): original fields are shown or under More details, and the count is rendered. */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { checkParity } from '../../src/compile/invariants/parity';
import { pathOf } from '../../src/types';
import { copyOf, node, planOf } from './fixtures';
import type { NodeSpec } from './fixtures';

const FIELDS = ['name', 'pricePerNight', 'maxGuests', 'floor', 'stepFree', 'shower', 'breakfast', 'accessibilityNotes'];
const arbSplit = fc
  .uniqueArray(fc.constantFrom(...FIELDS), { minLength: 1, maxLength: FIELDS.length })
  .chain((fields) =>
    fc.tuple(fc.constant(fields), fc.array(fc.boolean(), { minLength: fields.length, maxLength: fields.length })),
  );

const countNode: NodeSpec = { c: 'ss-more-details', text: 'step.room.more', count: '$hidden.count' };
const shownNode = (f: string): NodeSpec => ({
  c: 'ss-text-block', text: `step.room.${f}`, params: { N1: `$data.get_room_details.${f}` },
});

/** Builds the plan a correct simplifier would: shown fields on screen, the rest under More details. */
function simplified(fields: string[], hideFlags: boolean[]) {
  const hidden = fields.filter((_, i) => hideFlags[i]);
  const shown = fields.filter((_, i) => !hideFlags[i]);
  const nodes = [...shown.map(shownNode), ...(hidden.length > 0 ? [countNode] : [])];
  return { shown, hidden, plan: planOf(nodes.map(node), { moreDetails: hidden.map((f) => `room.${f}`) }) };
}

describe('I6 information parity: positive', () => {
  it('every original field shown or hidden-with-count passes', () => {
    fc.assert(
      fc.property(arbSplit, ([fields, flags]) => checkParity(simplified(fields, flags).plan, { originalFields: fields }).ok),
      { numRuns: 1000 },
    );
  });

  it('a form control for a field counts as showing it', () => {
    const plan = planOf([node({ c: 'ss-date', text: 'a.b', bind: { action: '$flow.answer', field: 'checkIn' } })]);
    expect(checkParity(plan, { originalFields: ['checkIn'] }).ok).toBe(true);
  });

  it('item template fields count: title binding and the params of line keys', () => {
    const copy = copyOf({ 'step.room.card.price': { text: '⟦N1⟧', params: ['pricePerNight'] }, 'action.choose.label': { text: 'Choose', boundTo: 'choose' } });
    const plan = planOf([node({ c: 'ss-choice-cards', items_from: '$data.s.rooms',
      item: { title: '$item.name', lines: ['step.room.card.price'], button: 'action.choose.label' } })]);
    expect(checkParity(plan, { originalFields: ['name', 'pricePerNight'], copy }).ok).toBe(true);
    expect(checkParity(plan, { originalFields: ['name', 'pricePerNight'] }).ok).toBe(false); // no copy: line fields unknown
  });
});

describe('I6 information parity: negative (planted violations must fail)', () => {
  it('a field dropped from both the screen and More details fails', () => {
    fc.assert(
      fc.property(arbSplit, fc.nat(), ([fields, flags], pick) => {
        const { plan } = simplified(fields, flags);
        const dropped = fields[pick % fields.length] as string;
        const stripped = planOf(
          plan.nodes.filter((n) => !JSON.stringify(n).includes(`.${dropped}"`)),
          { moreDetails: plan.moreDetails.filter((m) => !pathOf(m).endsWith(`.${dropped}`)) },
        );
        const r = checkParity(stripped, { originalFields: fields });
        return !r.ok && r.errors.some((e) => e.detail === `I6: field ${dropped} is neither shown nor under More details`);
      }),
      { numRuns: 500 },
    );
  });

  it('hidden details without a rendered count fail', () => {
    fc.assert(
      fc.property(arbSplit.filter(([, f]) => f.some(Boolean)), ([fields, flags]) => {
        const { plan } = simplified(fields, flags);
        const noCount = planOf(plan.nodes.filter((n) => n.c !== 'ss-more-details'), { moreDetails: plan.moreDetails });
        return !checkParity(noCount, { originalFields: fields }).ok;
      }),
    );
  });

  it('a count bound to something other than $hidden.count fails', () => {
    const plan = planOf([node({ ...countNode, count: '$data.x.count' })], { moreDetails: ['room.floor'] });
    expect(checkParity(plan, { originalFields: ['floor'] }).ok).toBe(false);
  });

  it('a value bound to a token the copy never renders is not shown', () => {
    const copy = copyOf({ 'step.room.name': { text: 'No tokens here' } });
    const plan = planOf([node({ c: 'ss-text-block', text: 'step.room.name', params: { N1: '$data.d.name' } })]);
    expect(checkParity(plan, { originalFields: ['name'] }).ok).toBe(true); // without copy: bound counts
    expect(checkParity(plan, { originalFields: ['name'], copy }).ok).toBe(false);
  });

  it('an empty plan fails when the original had fields', () => {
    expect(checkParity(planOf([]), { originalFields: ['name'] }).ok).toBe(false);
  });
});

describe('I6 with catalog 0.2.0 nodes', () => {
  it('data text, review values and list labels count as shown', () => {
    const plan = planOf([
      node({ c: 'ss-text-block', text: '$data.get_room_details.description' }),
      node({ c: 'ss-review', text: 'review.title', groups: [{ id: 'g', lines: [{ term: 'review.fee', value: '$data.q.cleaningFee' }] }] }),
      node({ c: 'ss-choice-list', legend: 'step.room.legend', bind: { field: 'room' }, items_from: '$data.s.rooms', item: { value: '$item.id', label: '$item.name' } }),
    ]);
    expect(checkParity(plan, { originalFields: ['description', 'cleaningFee', 'name', 'room'] }).ok).toBe(true);
    // the row value (an id) is not display text
    expect(checkParity(plan, { originalFields: ['id'] }).ok).toBe(false);
  });
});
