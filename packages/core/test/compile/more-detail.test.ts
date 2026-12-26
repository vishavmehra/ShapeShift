// D-98 / B-067: `plan.moreDetails` entries may be `{ path, term }`. Render draws them as one ss-review
// group under the counted More details; I6 reads the path, I4 and I7 read the term; v1 plans migrate.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createDataStore } from '../../src/data/store';
import { checkHonestLabels } from '../../src/compile/invariants/honest-labels';
import { checkParity } from '../../src/compile/invariants/parity';
import { checkTextRefs } from '../../src/compile/invariants/fidelity';
import { renderPlan } from '../../src/compile/render';
import type { RenderEnv, Tree } from '../../src/compile/render';
import { migratePlan } from '../../src/migrate';
import { buildCopyTable } from '../../src/text/tables';
import type { CopyEntry, CopyTableFile, JsonValue, MoreDetail } from '../../src/types';
import { glossary } from '../text/glossary';
import { copyOf, node, planOf } from './fixtures';
import { validators } from './schemas';
import { validatePlan } from '../../src/compile/validate';

const file = {
  meta: { locale: 'en-IN', version: 1 },
  'review.title': { text: 'Check your booking', noModel: true },
  'step.details.more': { text: '⟦N1⟧ more details', params: ['count'] },
  'detail.floor': { text: 'Floor' },
  'detail.access': { text: 'Access' },
  'screen.part': { text: 'Part ⟦N1⟧ of ⟦N2⟧', params: ['page', 'count'] },
  'value.yes': { text: 'Yes' },
  'value.no': { text: 'No' },
  'value.none': { text: 'Not stated' },
} as unknown as CopyTableFile;
const built = buildCopyTable(file);
if (!built.ok) throw new Error('fixture table must build');

const envWith = (data: Record<string, JsonValue>): RenderEnv => {
  const store = createDataStore();
  for (const [k, v] of Object.entries(data)) store.put(k as never, v);
  return { copy: built.ok ? built.table : (undefined as never), glossary, locale: 'en-IN', data: store, currencyOf: () => undefined };
};

const h1 = node({ c: 'ss-heading', level: 1, text: 'review.title' });
const more = node({ c: 'ss-more-details', text: 'step.details.more', count: '$hidden.count', params: { N1: '$hidden.count' } });
const planWith = (moreDetails: MoreDetail[]) => planOf([h1, more], { moreDetails });

const all = (t: Tree): Tree[] => [t, ...(t.children ?? []).flatMap(all)];
function drawn(moreDetails: MoreDetail[], data: Record<string, JsonValue>): Tree {
  const r = renderPlan(planWith(moreDetails), envWith(data));
  if (!r.ok) throw new Error(r.errors.map((e) => e.detail).join('; '));
  return r.value;
}

describe('render: named more details (D-98)', () => {
  it('draws { path, term } entries as one ss-review group inside the counted More details', () => {
    const tree = drawn(
      [{ path: 'room.floor', term: 'detail.floor' as never }, { path: 'room.access', term: 'detail.access' as never }],
      { room: { floor: 2, access: 'Step-free shower' } },
    );
    const d = all(tree).find((t) => t.tag === 'ss-more-details');
    expect(d?.attrs).toMatchObject({ text: '2 more details', count: '2' });
    const reviews = (d?.children ?? []).filter((c) => c.tag === 'ss-review');
    expect(reviews).toHaveLength(1);
    expect(reviews[0]?.props?.['groups']).toEqual([
      { id: 'more', lines: [{ term: 'Floor', value: '2' }, { term: 'Access', value: 'Step-free shower' }] },
    ]);
  });

  it('keeps a plain path as a bare text block next to the group, and counts both', () => {
    const tree = drawn(['room.note', { path: 'room.floor', term: 'detail.floor' as never }], { room: { note: 'Quiet', floor: 3 } });
    const d = all(tree).find((t) => t.tag === 'ss-more-details');
    expect(d?.attrs['count']).toBe('2');
    expect(d?.children?.map((c) => c.tag)).toEqual(['ss-text-block', 'ss-review']);
  });

  it('repeats the term for each item of a list, and counts each item', () => {
    const tree = drawn([{ path: 'room.access', term: 'detail.access' as never }], { room: { access: ['Ramp', 'Lift'] } });
    const d = all(tree).find((t) => t.tag === 'ss-more-details');
    expect(d?.attrs['count']).toBe('2');
    expect(d?.children?.[0]?.props?.['groups']).toEqual([
      { id: 'more', lines: [{ term: 'Access', value: 'Ramp' }, { term: 'Access', value: 'Lift' }] },
    ]);
  });

  it('adds no line, no group and no count for an entry the data does not have', () => {
    const tree = drawn([{ path: 'room.gone', term: 'detail.floor' as never }], { room: { floor: 1 } });
    expect(all(tree).some((t) => t.tag === 'ss-more-details' || t.tag === 'ss-review')).toBe(false);
  });

  it('fails closed when the term key is not in the copy table, naming the key and no value', () => {
    const r = renderPlan(planWith([{ path: 'room.floor', term: 'detail.nope' as never }]), envWith({ room: { floor: 7 } }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.map((e) => e.detail)).toEqual(['unknown copy key detail.nope']);
  });
});

describe('I6 with { path, term } entries: positive and negative property', () => {
  const FIELDS = ['floor', 'access', 'breakfast', 'shower', 'view'];
  const arbHidden = fc.uniqueArray(fc.constantFrom(...FIELDS), { minLength: 1, maxLength: FIELDS.length });
  const asEntries = (fields: string[]): MoreDetail[] => fields.map((f) => ({ path: `room.${f}`, term: 'detail.floor' as never }));

  it('a field listed with its term counts as listed, so nothing is lost', () => {
    fc.assert(
      fc.property(arbHidden, (hidden) => checkParity(planWith(asEntries(hidden)), { originalFields: hidden }).ok),
      { numRuns: 200 },
    );
  });

  it('dropping a named entry makes parity fail, and says which field', () => {
    fc.assert(
      fc.property(arbHidden, fc.nat(), (hidden, pick) => {
        const dropped = hidden[pick % hidden.length] as string;
        const rest = hidden.filter((f) => f !== dropped);
        const r = checkParity(planWith(asEntries(rest)), { originalFields: hidden });
        return !r.ok && r.errors.some((e) => e.detail === `I6: field ${dropped} is neither shown nor under More details`);
      }),
      { numRuns: 200 },
    );
  });

  it('a named entry with no counted More details node fails', () => {
    const plan = planOf([h1], { moreDetails: asEntries(['floor']) });
    expect(checkParity(plan, { originalFields: ['floor'] }).ok).toBe(false);
  });
});

describe('I4 and I7 read the term of an entry (D-98)', () => {
  const entries: Record<string, CopyEntry> = {
    'review.title': { text: 'Check your booking' } as CopyEntry,
    'step.details.more': { text: '⟦N1⟧ more details', params: ['count'] } as CopyEntry,
    'detail.floor': { text: 'Floor' } as CopyEntry,
    'detail.token': { text: 'Floor ⟦N1⟧', params: ['floor'] } as CopyEntry,
    'action.go.label': { text: 'Go', boundTo: 'go' } as CopyEntry,
  };
  const copy = copyOf(entries);
  const plan = (term: string) => planWith([{ path: 'room.floor', term: term as never }]);

  it('accepts a term that is a known key with no token and no action', () => {
    expect(checkTextRefs(plan('detail.floor'), copy).ok).toBe(true);
    expect(checkHonestLabels(plan('detail.floor'), copy).ok).toBe(true);
  });

  it.each([
    ['a key that is not in the table', 'detail.nope', 'copy key is not in the table'],
    ['a sentence instead of a key', 'Floor number', 'text is not a copy key'],
    ['a key that holds a token nothing fills', 'detail.token', 'a term holds a token nothing fills'],
  ])('I4 rejects %s', (_n, term, detail) => {
    const r = checkTextRefs(plan(term), copy);
    expect(r.ok).toBe(false);
    expect(r.errors.map((e) => e.detail)).toEqual([`I4: moreDetails 0: ${detail}`]);
  });

  it('I7 rejects an action label used as a term', () => {
    const r = checkHonestLabels(plan('action.go.label'), copy);
    expect(r.ok).toBe(false);
    expect(r.errors.map((e) => e.detail)).toEqual(['I7: moreDetails 0: action label used where it names no control']);
  });
});

describe('ScreenPlan v1 to v2 (migrate/index.ts)', () => {
  // The test validators carry a small stand-in catalog (heading, button, status), so the plan uses only those.
  const small = (moreDetails: MoreDetail[]) => planOf([h1, node({ c: 'ss-status' })], { moreDetails });
  const v1 = { ...small(['room.floor']), v: 1 };

  it('lifts a v1 plan to v2 unchanged apart from the version, and the result validates', () => {
    const r = migratePlan(v1);
    expect(r).toMatchObject({ ok: true, from: 1, to: 2 });
    if (!r.ok) return;
    expect(r.value).toEqual({ ...v1, v: 2 });
    expect(validatePlan(r.value, validators.plan).ok).toBe(true);
  });

  it('leaves a v2 plan as it is, refuses a newer one, and refuses a plan with no version', () => {
    expect(migratePlan(small([]))).toMatchObject({ ok: true, from: 2, to: 2 });
    expect(migratePlan({ ...v1, v: 3 })).toMatchObject({ ok: false, reason: 'future' });
    expect(migratePlan({ nodes: [] })).toMatchObject({ ok: false, reason: 'invalid' });
  });

  it('a v1 plan is refused by the validator until it has been migrated', () => {
    expect(validatePlan(v1, validators.plan).ok).toBe(false);
  });
});
