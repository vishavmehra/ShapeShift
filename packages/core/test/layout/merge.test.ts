// D-156: lean puts consecutive collect steps on one screen; large-simple does as far as its limit of three lets one page
// hold them (solveRun keeps a merged form only on one page); one-step never does.
// Positive: what merges, in what order, with whose buttons. Negative: what must never merge. Properties:
// the merged spec still obeys PR-04 (chunk limit), PR-05 (target size monotonic in b) and PR-06
// (deterministic), and shows every field once, in order (I6).
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import canonicalize from 'canonicalize';
import { DATE_ROWS, MERGED_PAGE_ROWS } from '../../src/config/thresholds';
import { derive } from '../../src/derive/derive';
import { mergeForms, sharesScreens } from '../../src/layout/merge';
import { solve } from '../../src/layout/solver';
import type { ButtonSpec, FieldSpec, SolveInput, Solved, StepSpec } from '../../src/layout/spec';
import { PRESET_IDS, type PresetId, type ScreenPlan } from '../../src/types';
import { profileArb } from '../derive/arbitraries';
import { FULL_CATALOG, derivedFor, field, key, viewportArb } from './fixtures';

const VIEWPORT = 800; // test data only
const TITLE = key('step.dates.title.run');
const btn = (action: string, label: string): ButtonSpec => ({ label: key(label), action: action as ButtonSpec['action'] });
const BACK = btn('$flow.back', 'action.back.label');
const CANCEL = btn('$flow.cancel', 'action.cancel.label');

/** A collect step of one field named `name`, like the hotel's dates, nights and guests. */
const step = (id: string, f: FieldSpec, over: Partial<StepSpec> = {}): StepSpec => ({
  step: id,
  title: key(`step.${id}.title`),
  fields: [f],
  submit: btn('$flow.continue', `submit.${id}`),
  advance: btn('$flow.next', 'action.next.label'),
  ...over,
});
const named = (name: string, kind: FieldSpec['kind'] = 'text', extra: Partial<FieldSpec> = {}): FieldSpec => ({ ...field(0, kind), name, label: key(`label.${name}`), ...extra });
const hotel = (): StepSpec[] => [
  step('dates', named('checkIn', 'date')),
  step('nights', named('nights', 'number'), { secondary: [BACK] }),
  step('guests', named('guests', 'number'), { secondary: [BACK] }),
];

const LEAN = derivedFor('keyboard-fast', 200);
const split = (specs: readonly StepSpec[], d = LEAN) => {
  const [first, ...rest] = specs;
  if (first === undefined) throw new Error('no specs');
  return mergeForms(first, rest, d, TITLE);
};
const ok = (i: SolveInput): Solved => {
  const r = solve(i);
  if (!r.ok) throw new Error(`solve failed: ${r.reason} ${r.detail ?? ''}`);
  return r.value;
};
const namesOf = (s: StepSpec): string[] => s.fields.map((f) => f.name);
const LEAN_PRESETS = PRESET_IDS.filter((p) => derivedFor(p, 200).structural.chunking === 'all');

describe('what merges in lean', () => {
  it('the hotel run: three steps become one screen with every field once, in order', () => {
    const m = split(hotel());
    expect(m.count).toBe(3);
    expect(namesOf(m.spec)).toEqual(['checkIn', 'nights', 'guests']);
  });

  it('the screen is the first step with the run heading, and the last step supplies the buttons', () => {
    const specs = hotel();
    const { spec } = split(specs);
    expect(spec.step).toBe('dates');
    expect(spec.title).toBe(TITLE);
    expect(spec.titleParams).toBeUndefined();
    expect(spec.submit).toEqual(specs[2]?.submit);
    expect(spec.advance).toEqual(specs[2]?.advance);
  });

  it('Back comes from the first step only: a later step\'s Back is not a second button', () => {
    expect(split(hotel()).spec.secondary).toBeUndefined();
    const withBack = hotel();
    withBack[0] = { ...step('dates', named('checkIn', 'date')), secondary: [BACK] };
    expect(split(withBack).spec.secondary).toEqual([BACK]);
  });

  it('a Cancel on every step is kept once', () => {
    const run = [step('a', named('a'), { secondary: [BACK, CANCEL] }), step('b', named('b'), { secondary: [BACK, CANCEL] })];
    const m = split(run);
    expect(m.count).toBe(2);
    expect(m.spec.secondary).toEqual([BACK, CANCEL]);
  });

  it('one step alone is returned unchanged', () => {
    const only = step('dates', named('checkIn', 'date'));
    const m = mergeForms(only, [], LEAN, TITLE);
    expect(m.count).toBe(1);
    expect(m.spec).toBe(only);
  });

  it('personal fields merge with each other', () => {
    const run = [step('n', named('guestName', 'text', { vault: true })), step('e', named('guestEmail', 'text', { vault: true }))];
    expect(split(run).count).toBe(2);
  });
});

describe('what never merges (negative)', () => {
  const stopsAt = (run: StepSpec[], count: number): void => {
    const m = split(run);
    expect(m.count).toBe(count);
    expect(namesOf(m.spec)).toEqual(run.slice(0, count).flatMap(namesOf));
  };

  it('a choice stays on its own screen, after a form or as the first step', () => {
    const rooms = step('choose_room', field(3, 'choice', 3));
    stopsAt([...hotel(), rooms], 3);
    const m = split([rooms, ...hotel()]);
    expect(m.count).toBe(1);
    expect(m.spec).toBe(rooms);
  });

  it('personal fields do not mix with ordinary ones, in either order', () => {
    const personal = step('n', named('guestName', 'text', { vault: true }));
    stopsAt([...hotel(), personal], 3);
    stopsAt([personal, ...hotel()], 1);
  });

  it('a step with mixed fields never merges', () => {
    const mixed = step('m', named('x'), { fields: [named('x'), named('guestName', 'text', { vault: true })] });
    expect(split([mixed, ...hotel()]).count).toBe(1);
    stopsAt([hotel()[0] as StepSpec, mixed], 1);
  });

  it('a field name already on the screen stops the run (every field once, I6)', () => {
    const [a, b] = hotel();
    stopsAt([a as StepSpec, b as StepSpec, step('again', named('checkIn', 'date'))], 2);
  });

  it('a Cancel the first step does not offer stops the run: it would be lost', () => {
    const [a, b, c] = hotel();
    stopsAt([a as StepSpec, b as StepSpec, { ...(c as StepSpec), secondary: [BACK, CANCEL] }], 2);
  });

  it('a step with no field has nothing to ask and does not join', () => {
    const [a] = hotel();
    stopsAt([a as StepSpec, step('empty', named('x'), { fields: [] }), ...hotel().slice(1)], 1);
  });

  it('only the longest prefix merges: the run is not reordered or skipped past a blocker', () => {
    const [a, b, c] = hotel();
    const rooms = step('choose_room', field(3, 'choice', 3));
    const m = split([a as StepSpec, rooms, b as StepSpec, c as StepSpec]);
    expect(m.count).toBe(1);
  });
});

const ONE_STEP = PRESET_IDS.filter((p) => derivedFor(p, 200).ability.chunkLimit === 1);
const FEW = PRESET_IDS.filter((p) => derivedFor(p, 200).ability.chunkLimit === 3);

describe('one-step is not touched, large-simple offers up to its limit (D-156)', () => {
  it('every preset with one field a screen keeps one step per screen, the same object back', () => {
    expect(ONE_STEP.length).toBeGreaterThan(0);
    for (const preset of ONE_STEP) {
      const d = derivedFor(preset, 200);
      expect(sharesScreens(d)).toBe(false);
      const specs = hotel();
      const m = split(specs, d);
      expect(m.count).toBe(1);
      expect(m.spec).toBe(specs[0]);
    }
  });

  it('every preset with a few fields a screen offers the arrival with the nights, not the guests: a date is DATE_ROWS of MERGED_PAGE_ROWS (design-doc §28)', () => {
    expect(FEW.length).toBeGreaterThan(0);
    for (const preset of FEW) {
      const d = derivedFor(preset, 200);
      expect(sharesScreens(d)).toBe(true);
      const m = split(hotel(), d);
      expect(m.count).toBe(2);
      expect(m.spec.fields.map((f) => f.name)).toEqual(['checkIn', 'nights']);
    }
  });

  it('rows are counted, not steps: three one-row questions share a page of three, a date with two more does not', () => {
    const d = derivedFor(FEW[0] as PresetId, 200);
    const plain = [step('a', named('a', 'number')), step('b', named('b', 'number')), step('c', named('c', 'number'))];
    expect(split(plain, d).count).toBe(MERGED_PAGE_ROWS);
    const dated = [step('x', named('x', 'date')), step('y', named('y', 'date')), step('z', named('z', 'number'))];
    expect(split(dated, d).count).toBe(1); // two dates are 2 x DATE_ROWS rows: more than a page
    const second = [step('x', named('x', 'number')), step('y', named('y', 'date')), step('z', named('z', 'number'))];
    expect(split(second, d).count).toBe(2); // 1 + DATE_ROWS rows fill the page
  });

  it('a page never holds more rows than MERGED_PAGE_ROWS with a limit, and lean has no row budget', () => {
    const rows = (fs: readonly FieldSpec[]): number => fs.reduce((n, f) => n + (f.kind === 'date' ? DATE_ROWS : 1), 0);
    const kinds = fc.array(fc.constantFrom<FieldSpec['kind']>('date', 'number', 'text'), { minLength: 2, maxLength: 6 });
    fc.assert(
      fc.property(kinds, (ks) => {
        const specs = ks.map((k, i) => step(`s${i}`, named(`f${i}`, k)));
        for (const preset of FEW) {
          const m = split(specs, derivedFor(preset, 200));
          expect(rows(m.spec.fields)).toBeLessThanOrEqual(Math.max(MERGED_PAGE_ROWS, rows(specs[0]?.fields ?? [])));
        }
        expect(split(specs, LEAN).count).toBe(specs.length); // lean: every compatible step joins
      }),
      { numRuns: 100 },
    );
  });

  it('every lean preset merges', () => {
    for (const preset of LEAN_PRESETS) {
      expect(sharesScreens(derivedFor(preset, 200))).toBe(true);
      expect(split(hotel(), derivedFor(preset, 200)).count).toBe(3);
    }
  });

  it('a damaged chunk limit never merges, whatever the structure says', () => {
    const d = { ...LEAN, ability: { ...LEAN.ability, chunkLimit: 1 } };
    expect(sharesScreens(d)).toBe(false);
    expect(split(hotel(), d).count).toBe(1);
  });

  it('PR-04: whatever the profile, no screen holds more fields than its limit (merged or not)', () => {
    fc.assert(
      fc.property(profileArb, viewportArb, fc.integer({ min: 1, max: 6 }), (profile, viewportHeightPx, n) => {
        const derived = derive(profile);
        const specs = Array.from({ length: n }, (_, i) => step(`s${i}`, named(`f${i}`, 'text')));
        const m = split(specs, derived);
        const { plans } = ok({ step: m.spec, derived, catalog: FULL_CATALOG, viewportHeightPx });
        const k = derived.ability.chunkLimit ?? Number.POSITIVE_INFINITY;
        for (const p of plans) expect(p.nodes.filter((x) => x.bind?.field !== undefined).length).toBeLessThanOrEqual(k);
        if (!sharesScreens(derived)) expect(m.count).toBe(1);
      }),
      { numRuns: 300 },
    );
  });
});

describe('the merged screen through the solver', () => {
  const fieldNodes = (p: ScreenPlan) => p.nodes.filter((n) => n.bind?.field !== undefined).map((n) => n.bind?.field);
  const sizeArb = fc.integer({ min: 2, max: 6 });
  const runArb = (n: number): StepSpec[] =>
    Array.from({ length: n }, (_, i) => step(`s${i}`, named(`f${i}`, (['text', 'number', 'date'] as const)[i % 3])));

  it('I6: every field is shown once and in order, on one or more pages', () => {
    fc.assert(
      fc.property(fc.constantFrom(...LEAN_PRESETS), sizeArb, viewportArb, fc.double({ min: 0, max: 1500, noNaN: true }), (preset, n, vp, b) => {
        const specs = runArb(n);
        const m = split(specs, derivedFor(preset, b));
        expect(m.count).toBe(n);
        const { plans } = ok({ step: m.spec, derived: derivedFor(preset, b), catalog: FULL_CATALOG, viewportHeightPx: vp });
        expect(plans.flatMap(fieldNodes)).toEqual(specs.flatMap(namesOf));
        expect(plans.every((p) => p.step === 'dates' || p.step === 's0')).toBe(true);
      }),
      { numRuns: 300 },
    );
  });

  it('the plan has one h1, the run heading, and the last step\'s button on the last page only', () => {
    const specs = hotel();
    const { plans } = ok({ step: split(specs).spec, derived: LEAN, catalog: FULL_CATALOG, viewportHeightPx: VIEWPORT });
    expect(plans).toHaveLength(1);
    expect(plans[0]?.nodes.map((n) => n.c)).toEqual(['ss-heading', 'ss-date', 'ss-stepper', 'ss-stepper', 'ss-button']);
    expect(plans[0]?.nodes[0]?.text).toBe(TITLE);
    expect(plans[0]?.nodes[4]).toMatchObject({ label: 'submit.guests', bind: { action: '$flow.continue' } });
  });

  it('PR-05: the merged screen\'s target size never shrinks as b grows', () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 1500, noNaN: true }), fc.double({ min: 0, max: 1500, noNaN: true }), viewportArb, (b1, b2, vp) => {
        const [lo, hi] = b1 <= b2 ? [b1, b2] : [b2, b1];
        const m = split(hotel());
        const at = (b: number) => ok({ step: m.spec, derived: derivedFor('keyboard-fast', b), catalog: FULL_CATALOG, viewportHeightPx: vp }).targetPx;
        expect(at(hi)).toBeGreaterThanOrEqual(at(lo));
      }),
      { numRuns: 300 },
    );
  });

  it('PR-06: the same run gives the same plans and the same hash, twice', () => {
    fc.assert(
      fc.property(fc.constantFrom(...PRESET_IDS), sizeArb, viewportArb, (preset, n, vp) => {
        const d = derivedFor(preset, 200);
        const run = (): ScreenPlan[] => [...ok({ step: split(runArb(n), d).spec, derived: d, catalog: FULL_CATALOG, viewportHeightPx: vp }).plans];
        const a = run();
        const b = run();
        expect(a).toEqual(b);
        expect(canonicalize(a)).toBe(canonicalize(b));
      }),
      { numRuns: 200 },
    );
  });

  it('never more screens than steps: merging cannot cost the visitor a screen', () => {
    fc.assert(
      fc.property(fc.constantFrom(...LEAN_PRESETS), sizeArb, viewportArb, (preset, n, vp) => {
        const d = derivedFor(preset, 200);
        const specs = runArb(n);
        const merged = ok({ step: split(specs, d).spec, derived: d, catalog: FULL_CATALOG, viewportHeightPx: vp }).plans.length;
        const apart = specs.reduce((sum, s) => sum + ok({ step: s, derived: d, catalog: FULL_CATALOG, viewportHeightPx: vp }).plans.length, 0);
        expect(merged).toBeLessThanOrEqual(apart);
      }),
      { numRuns: 300 },
    );
  });
});

describe('a mutant that merges when it should not is caught', () => {
  it('(guard) the tests above fail if merging ignored the chunk limit: a one-step run would count 3', () => {
    // If `sharesScreens` ignored a limit of one, the identity check in "not touched" would fail; prove the check can
    // fail by asking the other question directly.
    expect(split(hotel(), derivedFor('one-step', 200)).count).not.toBe(3);
  });
});

export type { PresetId };
