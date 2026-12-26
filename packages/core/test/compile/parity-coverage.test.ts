// The parity coverage meter (T-199) agrees with I6: a plan I6 passes has nothing missing and a ratio of 1, a plan I6 refuses
// for a dropped field lists exactly that field. The meter measures; the invariant stays the gate (parity.property.test.ts).
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { checkParity } from '../../src/compile/invariants/parity';
import { coverageLine, parityCoverage } from '../../src/compile/parity-coverage';
import { node, planOf } from './fixtures';
import type { NodeSpec } from './fixtures';

const FIELDS = ['name', 'pricePerNight', 'maxGuests', 'floor', 'stepFree', 'shower', 'breakfast', 'accessibilityNotes'];
const countNode: NodeSpec = { c: 'ss-more-details', text: 'step.room.more', count: '$hidden.count' };
const shownNode = (f: string): NodeSpec => ({ c: 'ss-text-block', text: `step.room.${f}`, params: { N1: `$data.get_room_details.${f}` } });

/** Shown fields on screen, hidden ones under a counted More details, dropped ones nowhere. */
function planWith(shown: string[], hidden: string[]) {
  const nodes = [...shown.map(shownNode), ...(hidden.length > 0 ? [countNode] : [])];
  return planOf(nodes.map(node), { moreDetails: hidden.map((f) => `room.${f}`) });
}

const arbSplit = fc
  .uniqueArray(fc.constantFrom(...FIELDS), { minLength: 1, maxLength: FIELDS.length })
  .chain((fields) => fc.tuple(fc.constant(fields), fc.array(fc.constantFrom('shown', 'hidden', 'dropped'), { minLength: fields.length, maxLength: fields.length })));

describe('parityCoverage', () => {
  it('counts shown, hidden and missing facts', () => {
    const c = parityCoverage(planWith(['name', 'floor'], ['shower']), { originalFields: ['name', 'floor', 'shower', 'breakfast'] });
    expect(c).toMatchObject({ original: 4, shown: 2, hidden: 1, missing: ['breakfast'] });
    expect(c.ratio).toBeCloseTo(0.75, 10);
  });

  it('a fact that is drawn and also listed counts once, as shown', () => {
    const c = parityCoverage(planWith(['name'], ['name']), { originalFields: ['name'] });
    expect(c).toMatchObject({ original: 1, shown: 1, hidden: 0, missing: [] });
  });

  it('an original with no facts has a ratio of 1 (nothing to lose), and a repeated field counts once', () => {
    expect(parityCoverage(planWith([], []), { originalFields: [] }).ratio).toBe(1);
    expect(parityCoverage(planWith(['name'], []), { originalFields: ['name', 'name'] }).original).toBe(1);
  });

  it('a plan with nothing on it misses every fact (negative)', () => {
    const c = parityCoverage(planWith([], []), { originalFields: ['name', 'floor'] });
    expect(c).toMatchObject({ shown: 0, hidden: 0, missing: ['name', 'floor'], ratio: 0 });
  });

  it('property: the meter and I6 agree. Nothing missing exactly when the fields pass, and each missing fact is one I6 names', () => {
    fc.assert(
      fc.property(arbSplit, ([fields, how]) => {
        const shown = fields.filter((_, i) => how[i] === 'shown');
        const hidden = fields.filter((_, i) => how[i] === 'hidden');
        const dropped = fields.filter((_, i) => how[i] === 'dropped');
        const plan = planWith(shown, hidden);
        const c = parityCoverage(plan, { originalFields: fields });
        const failed = checkParity(plan, { originalFields: fields }).errors.filter((e) => e.detail.includes('neither shown nor under More details'));
        expect(c.missing).toEqual(dropped);
        expect(c.shown).toBe(shown.length);
        expect(c.hidden).toBe(hidden.length);
        expect(failed).toHaveLength(dropped.length);
        for (const f of dropped) expect(failed.some((e) => e.detail.includes(`field ${f} `))).toBe(true);
        expect(c.ratio === 1).toBe(dropped.length === 0);
      }),
      { numRuns: 300 },
    );
  });
});

describe('coverageLine', () => {
  it('says counts only: no field name, no value', () => {
    const line = coverageLine('room_details', parityCoverage(planWith(['name'], ['shower']), { originalFields: ['name', 'shower', 'floor'] }));
    expect(line).toBe('room_details: 3 facts, 1 shown, 1 under More details, 1 missing');
    expect(line).not.toMatch(/name|shower|floor/);
  });
});
