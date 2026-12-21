// LayoutWhy builder: the report must be true to the plan it explains (same class, same target,
// same page count), deterministic, and carry no ability value finer than the screen already shows
// (R6). Written to the contract in types/why.ts.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { TARGET_SIZES_PX } from '../../src/config/thresholds';
import { derive } from '../../src/derive/derive';
import { solve } from '../../src/layout/solver';
import type { CatalogView, ChoiceSpec, FieldSpec, ScreenSpec, SolveInput } from '../../src/layout/spec';
import { buildLayoutWhy } from '../../src/layout/why';
import { PRESET_IDS } from '../../src/types';
import type { Ability, LayoutWhy, PresetId } from '../../src/types';
import { profileArb } from '../derive/arbitraries';
import { FULL_CATALOG, catalogOf, derivedFor, field, stepOf, viewportArb } from './fixtures';
import { LIVE_CATALOG, infoSpec, reviewSpec } from './screen-fixtures';

const VIEWPORT = 800; // test data only
const presetArb = fc.constantFrom(...PRESET_IDS);

function why(step: ScreenSpec, preset: PresetId | undefined, over: Partial<SolveInput> = {}, b = 150): LayoutWhy {
  const input: SolveInput = { step, derived: derivedFor(preset, b), catalog: FULL_CATALOG, viewportHeightPx: VIEWPORT, ...over };
  const r = solve(input);
  if (!r.ok) throw new Error(r.reason);
  return buildLayoutWhy(input, r.value, preset);
}
const texts = (n: number) => stepOf(Array.from({ length: n }, (_, i) => field(i, 'text')));
const numbers = (x: unknown): number[] =>
  typeof x === 'number' ? [x] : typeof x === 'object' && x !== null ? Object.values(x).flatMap(numbers) : [];
const only = <K extends LayoutWhy['rejected'][number]['kind']>(w: LayoutWhy, kind: K) =>
  w.rejected.filter((r): r is Extract<LayoutWhy['rejected'][number], { kind: K }> => r.kind === kind);

describe('what the report states', () => {
  it('names the class, its five choices, the limit, the pages and the preset', () => {
    const d = derivedFor('one-step', 150);
    const w = why(texts(4), 'one-step');
    expect(w).toMatchObject({ v: 1, step: 'room', preset: 'one-step', classId: d.classId, structural: d.structural, chunkLimit: 1, pages: 4 });
  });

  it('leaves `preset` out when the profile has none', () => {
    expect('preset' in why(texts(1), undefined)).toBe(false);
  });

  it('target: the size, the floor, the gap, and where the floor came from', () => {
    // No measured pointer: the floor is the preset's own size and the pointer is the default.
    const derived = derive({ v: 1, needs: {}, updated: '2027-01-02', preset: 'large-simple' });
    const w = why(texts(2), 'large-simple', { derived });
    expect(w.target).toMatchObject({ floorPx: derived.tokens.targetPx, gapPx: derived.tokens.spacing, floorFrom: 'preset', pointer: 'typical' });
    expect(w.target.px).toBeGreaterThanOrEqual(w.target.floorPx);
  });

  it('a measured error rate that raises the floor above the preset default says `raised`', () => {
    const w = why(texts(1), 'large-simple', { derived: derivedFor('large-simple', 150, 0.6) });
    expect(w.target.floorPx).toBeGreaterThan(derivedFor('large-simple', 150).tokens.targetPx);
    expect(w.target.floorFrom).toBe('raised');
  });

  it('pointer is a band against the preset default: faster, typical, slower', () => {
    expect(why(texts(1), 'large-simple', {}, 20).target.pointer).toBe('faster');
    expect(why(texts(1), 'large-simple', {}, 150).target.pointer).toBe('typical');
    expect(why(texts(1), 'large-simple', {}, 900).target.pointer).toBe('slower');
  });

  it('a slower pointer that grows the target rejects the next smaller size on cost', () => {
    const w = why(texts(2), 'large-simple', {}, 900);
    expect(w.target.px).toBeGreaterThan(w.target.floorPx);
    const below = [...TARGET_SIZES_PX].filter((s) => s < w.target.px).pop();
    expect(only(w, 'target')).toContainEqual({ kind: 'target', px: below, reason: 'cost' });
  });

  it('at the floor, the size below it is rejected on the floor (monotonic rule)', () => {
    const w = why(texts(2), 'large-simple', {}, 20);
    expect(w.target.px).toBe(w.target.floorPx);
    const below = [...TARGET_SIZES_PX].filter((s) => s < w.target.floorPx).pop();
    const rejected = only(w, 'target').filter((r) => r.reason === 'floor');
    expect(rejected).toEqual(below === undefined ? [] : [{ kind: 'target', px: below, reason: 'floor' }]);
  });

  it('the next larger size is rejected on cost, unless the target is already the largest', () => {
    const w = why(texts(2), 'large-simple', {}, 150);
    const above = TARGET_SIZES_PX.find((s) => s > w.target.px);
    const larger = only(w, 'target').filter((r) => r.px > w.target.px);
    expect(larger).toEqual(above === undefined ? [] : [{ kind: 'target', px: above, reason: 'cost' }]);
  });

  it('the estimate is whole seconds, at least one', () => {
    for (const n of [0, 1, 6]) {
      const { estimateS } = why(texts(n), 'keyboard-fast');
      expect(Number.isInteger(estimateS) && estimateS >= 1).toBe(true);
    }
  });
});

describe('page alternatives', () => {
  it('a chunk limit that forced a split rejects "one page" on the limit', () => {
    const w = why(texts(4), 'one-step');
    expect(only(w, 'pages')).toEqual([{ kind: 'pages', count: 1, reason: 'limit' }]);
  });

  it('a split nothing forced rejects "one page" on cost', () => {
    // The real solver seldom splits lean (no limit), so hand it a two-page result for a lean step.
    const input: SolveInput = { step: texts(3), derived: derivedFor('keyboard-fast', 150), catalog: FULL_CATALOG, viewportHeightPx: VIEWPORT };
    const r = solve(input);
    if (!r.ok) throw new Error(r.reason);
    const [page] = r.value.plans;
    if (page === undefined) throw new Error('no plan');
    const w = buildLayoutWhy(input, { ...r.value, plans: [page, page] }, 'keyboard-fast');
    expect([w.chunkLimit, w.pages, only(w, 'pages')]).toEqual([null, 2, [{ kind: 'pages', count: 1, reason: 'cost' }]]);
  });

  it('a single page rejects "two pages" on cost; a one-field step has no alternative', () => {
    const one = why(texts(3), 'keyboard-fast', { viewportHeightPx: 2400 });
    expect(one.pages).toBe(1);
    expect(only(one, 'pages')).toEqual([{ kind: 'pages', count: 2, reason: 'cost' }]);
    expect(only(why(texts(1), 'keyboard-fast'), 'pages')).toEqual([]);
  });

  it('review pages count groups; info is one page with no page alternative', () => {
    const review = why(reviewSpec(), 'one-step', { catalog: LIVE_CATALOG });
    expect(review.pages).toBe(3);
    expect(only(review, 'pages')).toEqual([{ kind: 'pages', count: 1, reason: 'limit' }]);
    const info = why(infoSpec(), 'one-step', { catalog: LIVE_CATALOG });
    expect([info.pages, only(info, 'pages')]).toEqual([1, []]);
  });
});

describe('choice alternatives', () => {
  const room = stepOf([field(0, 'choice', 8)]);
  const without = (...gone: string[]): CatalogView => catalogOf(...[...FULL_CATALOG.components].filter((c) => !gone.includes(c)));

  it('nothing is rejected when the class preference was used', () => {
    expect(only(why(room, 'large-simple'), 'choice')).toEqual([]); // cards, with "more"
    expect(only(why(room, 'keyboard-fast'), 'choice')).toEqual([]); // list
  });

  it('a component the catalog lacks is rejected as `catalog`', () => {
    const w = why(room, 'keyboard-fast', { catalog: without('ss-choice-list') });
    expect(only(w, 'choice')).toEqual([{ kind: 'choice', component: 'ss-choice-list', reason: 'catalog' }]);
  });

  it('cards that would hide options with no way to count them are rejected as `invariant`', () => {
    const noMore = (f: FieldSpec): FieldSpec => ({
      ...f,
      choice: Object.fromEntries(Object.entries(f.choice ?? {}).filter(([k]) => k !== 'more')) as ChoiceSpec,
    });
    const bare = stepOf([noMore(field(0, 'choice', 8))]);
    expect(only(why(bare, 'large-simple'), 'choice')).toEqual([{ kind: 'choice', component: 'ss-choice-cards', reason: 'invariant' }]);
    // Cards also need the disclosure component itself.
    const noDisclosure = why(room, 'large-simple', { catalog: without('ss-more-details') });
    expect(only(noDisclosure, 'choice')).toEqual([{ kind: 'choice', component: 'ss-choice-cards', reason: 'catalog' }]);
  });
});

describe('consistency with the plans it explains', () => {
  const spec = (n: number, kinds: number) =>
    stepOf(Array.from({ length: n }, (_, i) => field(i, (['text', 'number', 'date', 'choice'] as const)[i % kinds] ?? 'text', 2 + (i % 9))));

  it('same class, same target, same page count, same limit, for any step, profile and viewport', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 9 }), fc.integer({ min: 1, max: 4 }), profileArb, viewportArb, (n, kinds, profile, viewportHeightPx) => {
        const input: SolveInput = { step: spec(n, kinds), derived: derive(profile), catalog: FULL_CATALOG, viewportHeightPx };
        const r = solve(input);
        if (!r.ok) throw new Error(r.reason);
        const w = buildLayoutWhy(input, r.value, profile.preset);
        for (const p of r.value.plans) expect(p.class).toBe(w.classId);
        expect(w.target.px).toBe(r.value.targetPx);
        expect(w.pages).toBe(r.value.plans.length);
        expect(w.chunkLimit).toBe(input.derived.ability.chunkLimit);
        expect(w.structural).toEqual(input.derived.structural);
        expect(w.target.floorPx).toBe(input.derived.tokens.targetPx);
        expect(w.step).toBe(r.value.plans[0]?.step);
      }),
      { numRuns: 300 },
    );
  });

  it('every rejection is an option that was not taken, with a reason that fits its kind', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 9 }), presetArb, viewportArb, fc.double({ min: 0, max: 1500, noNaN: true }), (n, preset, vp, b) => {
        const w = why(spec(n, 4), preset, { viewportHeightPx: vp }, b);
        for (const r of w.rejected) {
          if (r.kind === 'target') {
            expect(r.px).not.toBe(w.target.px);
            expect(TARGET_SIZES_PX as readonly number[]).toContain(r.px);
            expect(r.reason === 'floor' ? r.px < w.target.floorPx : r.reason === 'cost').toBe(true);
          }
          if (r.kind === 'pages') {
            expect(r.count).not.toBe(w.pages);
            expect(r.reason === 'limit' ? w.chunkLimit !== null && n > w.chunkLimit : true).toBe(true);
          }
        }
        expect(new Set(w.rejected.map((r) => JSON.stringify(r))).size).toBe(w.rejected.length);
      }),
      { numRuns: 300 },
    );
  });

  it('is deterministic and does not mutate what it reads', () => {
    const input: SolveInput = { step: spec(5, 4), derived: derivedFor('large-simple', 300), catalog: FULL_CATALOG, viewportHeightPx: VIEWPORT };
    const r = solve(input);
    if (!r.ok) throw new Error(r.reason);
    const before = JSON.stringify([input, r.value]);
    const a = buildLayoutWhy(input, r.value, 'large-simple');
    expect(buildLayoutWhy(structuredClone(input), structuredClone(r.value), 'large-simple')).toEqual(a);
    expect(JSON.stringify([input, r.value])).toBe(before);
  });
});

describe('privacy: nothing finer than the screen implies (R6)', () => {
  const RAW = { a: 187.4321, b: 163.7283, errorRate: 0.0417 };
  const raw = (over: Partial<Ability> = {}) => ({ ...derivedFor('large-simple', 150), ability: { ...derivedFor('large-simple', 150).ability, fittsA: RAW.a, fittsB: RAW.b, errorRate: RAW.errorRate, ...over } });

  it('holds no raw Fitts or error value, and every number is a whole number', () => {
    const w = why(texts(3), 'large-simple', { derived: raw() });
    const json = JSON.stringify(w);
    for (const v of Object.values(RAW)) expect(json).not.toContain(String(v));
    for (const n of numbers(w)) expect(Number.isInteger(n)).toBe(true);
  });

  it('values in one bin give the same report, so the report cannot tell them apart', () => {
    const base = why(texts(3), 'large-simple', { derived: raw() });
    expect(why(texts(3), 'large-simple', { derived: raw({ fittsB: 149.9, fittsA: 201 }) })).toEqual(base);
    expect(why(texts(3), 'large-simple', { derived: raw({ fittsB: 160.2 }) })).toEqual(base);
  });

  it('has exactly the fields of the contract and no others', () => {
    const w = why(texts(3), 'large-simple');
    expect(Object.keys(w).sort()).toEqual(['chunkLimit', 'classId', 'estimateS', 'pages', 'preset', 'rejected', 'step', 'structural', 'target', 'v']);
    expect(Object.keys(w.target).sort()).toEqual(['floorFrom', 'floorPx', 'gapPx', 'pointer', 'px']);
  });
});
