// Independent check (B13, verifier): ScreenPlan v2 and its migration, over random plans.
//   - a v1 plan migrates to the same plan with v = 2 and validates; the v1 form alone does not (positive);
//   - the plan hash moves with the version, so a signed record of a v1 plan can never vouch for its v2 form (I5, fail safe);
//   - I6 reads a `moreDetails` entry by its path whichever form it has: strings, { path, term } and any mix give the same
//     verdict, and dropping one entry of any form is caught (positive and negative);
//   - migration is pure: it does not touch its input and a second pass changes nothing.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { planHash } from '../../src/compile/plan-hash';
import { checkParity } from '../../src/compile/invariants/parity';
import { validatePlan } from '../../src/compile/validate';
import { migratePlan } from '../../src/migrate';
import { pathOf } from '../../src/types';
import type { MoreDetail } from '../../src/types';
import { node, planOf } from './fixtures';
import { validators } from './schemas';

const FIELDS = ['floor', 'access', 'breakfast', 'shower', 'view', 'cleaning'];
const h1 = node({ c: 'ss-heading', level: 1, text: 'review.title' });
const more = node({ c: 'ss-more-details', text: 'step.details.more', count: '$hidden.count', params: { N1: '$hidden.count' } });
const status = node({ c: 'ss-status' });

const arbFields = fc.uniqueArray(fc.constantFrom(...FIELDS), { minLength: 0, maxLength: FIELDS.length });
const asString = (f: string): MoreDetail => `room.${f}`;
const asNamed = (f: string): MoreDetail => ({ path: `room.${f}`, term: 'detail.floor' as never });
/** Each field as a string or as a named entry, by a coin per field. */
const arbForms = (fields: string[]) => fc.array(fc.boolean(), { minLength: fields.length, maxLength: fields.length }).map((coins) => fields.map((f, i) => (coins[i] === true ? asNamed(f) : asString(f))));

const arbV1 = arbFields.map((fields) => ({ ...planOf([h1, status], { moreDetails: fields.map(asString) }), v: 1 }));

describe('ScreenPlan v1 to v2 migration (positive)', () => {
  it('lifts any v1 plan to the same plan at v2, which validates; the v1 form alone is refused', () => {
    fc.assert(
      fc.property(arbV1, (v1) => {
        const r = migratePlan(v1);
        expect(r).toMatchObject({ ok: true, from: 1, to: 2 });
        if (!r.ok) return;
        expect(r.value).toEqual({ ...v1, v: 2 });
        expect(validatePlan(r.value, validators.plan).ok).toBe(true);
        expect(validatePlan(v1, validators.plan).ok).toBe(false);
      }),
      { numRuns: 200 },
    );
  });

  it('is pure and settles: the input is untouched and a second pass is the identity', () => {
    fc.assert(
      fc.property(arbV1, (v1) => {
        const before = JSON.stringify(v1);
        const once = migratePlan(v1);
        expect(JSON.stringify(v1)).toBe(before);
        if (!once.ok) throw new Error('v1 must migrate');
        const twice = migratePlan(once.value);
        expect(twice).toMatchObject({ ok: true, from: 2, to: 2 });
        if (twice.ok) expect(twice.value).toEqual(once.value);
      }),
      { numRuns: 100 },
    );
  });

  it('a newer version, no version and a non-integer version are refused, never guessed at', () => {
    fc.assert(
      fc.property(arbV1, fc.integer({ min: 3, max: 50 }), (v1, v) => {
        expect(migratePlan({ ...v1, v })).toMatchObject({ ok: false, reason: 'future' });
        const { v: _gone, ...bare } = v1; void _gone; // `v` is dropped on purpose: a plan with no version
        expect(migratePlan(bare)).toMatchObject({ ok: false, reason: 'invalid' });
        expect(migratePlan({ ...v1, v: 1.5 })).toMatchObject({ ok: false, reason: 'invalid' });
      }),
      { numRuns: 60 },
    );
  });
});

describe('the hash moves with the version (negative: an old record cannot vouch for a new plan)', () => {
  it('a plan at v1 and the same plan at v2 never hash alike, and v2 is deterministic', async () => {
    await fc.assert(
      fc.asyncProperty(arbV1, async (v1) => {
        const r = migratePlan(v1);
        if (!r.ok) throw new Error('v1 must migrate');
        expect(await planHash(v1 as never)).not.toBe(await planHash(r.value as never));
        expect(await planHash(r.value as never)).toBe(await planHash(JSON.parse(JSON.stringify(r.value)) as never));
      }),
      { numRuns: 100 },
    );
  });
});

describe('I6 reads an entry by its path, whatever its form', () => {
  const plan = (entries: MoreDetail[]) => planOf([h1, more], { moreDetails: entries });

  it('strings, named entries and any mix give the same, passing, verdict for the same fields', () => {
    fc.assert(
      fc.property(
        arbFields.filter((f) => f.length > 0).chain((fields) => fc.tuple(fc.constant(fields), arbForms(fields))),
        ([fields, mixed]) => {
          const verdicts = [fields.map(asString), fields.map(asNamed), mixed].map((entries) => checkParity(plan(entries), { originalFields: fields }).ok);
          expect(verdicts).toEqual([true, true, true]);
          expect(mixed.map(pathOf)).toEqual(fields.map((f) => `room.${f}`));
        },
      ),
      { numRuns: 200 },
    );
  });

  it('dropping any one entry, in any form, fails and names the field', () => {
    fc.assert(
      fc.property(
        arbFields.filter((f) => f.length > 0).chain((fields) => fc.tuple(fc.constant(fields), arbForms(fields), fc.nat())),
        ([fields, mixed, pick]) => {
          const dropped = fields[pick % fields.length] as string;
          const rest = mixed.filter((e) => pathOf(e) !== `room.${dropped}`);
          const r = checkParity(plan(rest), { originalFields: fields });
          expect(r.ok).toBe(false);
          expect(r.errors.map((e) => e.detail)).toContain(`I6: field ${dropped} is neither shown nor under More details`);
        },
      ),
      { numRuns: 200 },
    );
  });

  it('an entry for a field the original never had does not stand in for one it did (negative)', () => {
    fc.assert(
      fc.property(fc.constantFrom(...FIELDS), (field) => {
        const other = FIELDS.find((f) => f !== field) as string;
        for (const make of [asString, asNamed]) {
          expect(checkParity(plan([make(other)]), { originalFields: [field] }).ok).toBe(false);
        }
      }),
      { numRuns: 30 },
    );
  });
});
