// G1: the solver's non-form screens (review, info and result), action buttons, and FieldSpec.vault.
// Every plan is judged by the real compiler (checkPlan: Ajv against the live catalog plus I1-I8),
// not by a copy of its rules, so a change on either side that breaks the contract fails here.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { checkPlan } from '../../src/compile/check-plan';
import { CHUNK_LIMIT_FEW } from '../../src/config/thresholds';
import { planKey } from '../../src/layout/cache';
import { solve } from '../../src/layout/solver';
import type { FieldSpec, ScreenSpec, SolveInput, Solved, StepSpec } from '../../src/layout/spec';
import { PRESET_IDS } from '../../src/types';
import type { ScreenNode, ScreenPlan } from '../../src/types';
import { key } from '../compile/fixtures';
import {
  BUTTON, HOTEL_GROUPS, LIVE_CATALOG, REVIEW_CONTEXT, REVIEW_DETAILS, STEPS, ctxFor, infoSpec, liveValidators,
  infoPlain, resultSpec, reviewSpec,
} from './screen-fixtures';
import { derivedFor, field, stepOf, viewportArb } from './fixtures';

const presetArb = fc.constantFrom(...PRESET_IDS);
const abilityArb = fc.double({ min: 0, max: 1500, noNaN: true });

const input = (step: ScreenSpec, preset: (typeof PRESET_IDS)[number], b = 200, viewportHeightPx = 800): SolveInput => ({
  step,
  derived: derivedFor(preset, b),
  catalog: LIVE_CATALOG,
  viewportHeightPx,
});
const ok = (i: SolveInput): Solved => {
  const r = solve(i);
  if (!r.ok) throw new Error(`solve failed: ${r.reason} ${r.detail ?? ''}`);
  return r.value;
};
const reviewCtx = (plans: readonly ScreenPlan[], over = {}) =>
  ctxFor(STEPS.review, plans, { review: REVIEW_CONTEXT, originalFields: REVIEW_DETAILS.map((k) => (k === 'cancellation' ? 'cancellationTerm' : k)), ...over });
/** Fails with every compiler violation, so a red test says which invariant. */
const complaints = (plan: ScreenPlan, ctx: ReturnType<typeof ctxFor>): string[] => {
  const r = checkPlan(plan, liveValidators.plan, ctx);
  return r.ok ? [] : r.errors.map((e) => e.detail);
};
const buttons = (p: ScreenPlan): ScreenNode[] => p.nodes.filter((n) => n.c === 'ss-button');
const linesOf = (plans: readonly ScreenPlan[]) =>
  plans.flatMap((p) => p.nodes.flatMap((n) => (n.groups ?? []).flatMap((g) => g.lines)));
const groupsOf = (plans: readonly ScreenPlan[]) => plans.flatMap((p) => p.nodes.flatMap((n) => n.groups ?? []));
const limitOf = (preset: (typeof PRESET_IDS)[number]) => derivedFor(preset, 200).ability.chunkLimit;

describe('review screens (I8)', () => {
  it('every page of every mode passes the compiler, I1-I8 included', () => {
    fc.assert(
      fc.property(presetArb, abilityArb, viewportArb, (preset, b, vp) => {
        const { plans } = ok(input(reviewSpec(), preset, b, vp));
        for (const p of plans) expect(complaints(p, reviewCtx(plans))).toEqual([]);
      }),
      { numRuns: 300 },
    );
  });

  it('shows every line once, in order, whatever the mode and viewport', () => {
    fc.assert(
      fc.property(presetArb, abilityArb, viewportArb, (preset, b, vp) => {
        const { plans } = ok(input(reviewSpec(), preset, b, vp));
        expect(linesOf(plans)).toEqual(HOTEL_GROUPS.flatMap((g) => g.lines));
        expect(groupsOf(plans).map((g) => g.id)).toEqual(HOTEL_GROUPS.map((g) => g.id));
      }),
      { numRuns: 300 },
    );
  });

  it('never splits a group, and puts at most the chunk limit of groups on a page (PR-04)', () => {
    fc.assert(
      fc.property(presetArb, abilityArb, viewportArb, (preset, b, vp) => {
        const { plans } = ok(input(reviewSpec(), preset, b, vp));
        const limit = limitOf(preset);
        for (const p of plans) {
          const gs = groupsOf([p]);
          expect(gs.length).toBeGreaterThan(0);
          if (limit !== null) expect(gs.length).toBeLessThanOrEqual(limit);
          for (const g of gs) expect(g.lines).toEqual(HOTEL_GROUPS.find((h) => h.id === g.id)?.lines);
        }
      }),
      { numRuns: 300 },
    );
  });

  it('lean is one page, one-step is one group per page, large needs at least n / CHUNK_LIMIT_FEW', () => {
    expect(ok(input(reviewSpec(), 'keyboard-fast')).plans).toHaveLength(1);
    expect(ok(input(reviewSpec(), 'one-step')).plans).toHaveLength(HOTEL_GROUPS.length);
    const few = ok(input(reviewSpec(), 'large-simple')).plans;
    expect(few.length).toBeGreaterThanOrEqual(Math.ceil(HOTEL_GROUPS.length / CHUNK_LIMIT_FEW));
  });

  it('page index and count agree, and a one-page review has no page key (D-64)', () => {
    const split = ok(input(reviewSpec(), 'one-step')).plans;
    split.forEach((p, i) => expect(p.page).toEqual({ index: i, count: split.length }));
    expect(ok(input(reviewSpec(), 'keyboard-fast')).plans[0]?.page).toBeUndefined();
  });

  it('only the last page can commit; earlier pages carry the advance button (I3)', () => {
    const { plans } = ok(input(reviewSpec(), 'one-step'));
    plans.forEach((p, i) => {
      const actions = buttons(p).map((b) => b.bind?.action);
      expect(actions.includes('$flow.book_room')).toBe(i === plans.length - 1);
      expect(actions.includes('$flow.next')).toBe(i < plans.length - 1);
    });
  });

  it('has one h1 and no review heading of its own', () => {
    const { plans } = ok(input(reviewSpec(), 'one-step'));
    for (const p of plans) {
      expect(p.nodes.filter((n) => n.c === 'ss-heading' && n.level === 1)).toHaveLength(1);
      expect(p.nodes.find((n) => n.c === 'ss-review')?.text).toBeUndefined();
    }
  });

  it('is a live check: the compiler rejects a plan from which a price line was dropped', () => {
    const { plans } = ok(input(reviewSpec(), 'keyboard-fast'));
    const dropWithoutTotal = (n: ScreenNode): ScreenNode =>
      n.c === 'ss-review'
        ? { ...n, groups: (n.groups ?? []).map((g) => ({ ...g, lines: g.lines.filter((l) => l.kind !== 'total') })) }
        : n;
    const dropped: ScreenPlan[] = plans.map((p) => ({ ...p, nodes: p.nodes.map(dropWithoutTotal) }));
    expect(complaints(dropped[0] as ScreenPlan, reviewCtx(dropped)).some((m) => m.startsWith('I8'))).toBe(true);
  });

  it('refuses a spec it cannot show whole, and a catalog without ss-review', () => {
    const empty = solve(input(reviewSpec({ groups: [] }), 'keyboard-fast'));
    expect(!empty.ok && empty.reason).toBe('bad-spec');
    const noLines = solve(input(reviewSpec({ groups: [{ id: 'stay', lines: [] }] }), 'keyboard-fast'));
    expect(!noLines.ok && noLines.reason).toBe('bad-spec');
    const twice = solve(input(reviewSpec({ groups: [...HOTEL_GROUPS, ...HOTEL_GROUPS] }), 'keyboard-fast'));
    expect(!twice.ok && twice.reason).toBe('bad-spec');
    const components = new Set([...LIVE_CATALOG.components].filter((c) => c !== 'ss-review'));
    const noReview = solve({ ...input(reviewSpec(), 'keyboard-fast'), catalog: { ...LIVE_CATALOG, components } });
    expect(!noReview.ok && noReview.reason).toBe('no-component');
  });

  it('is deterministic and does not mutate its spec', () => {
    const spec = reviewSpec();
    const before = JSON.stringify(spec);
    expect(ok(input(spec, 'one-step'))).toEqual(ok(input(structuredClone(spec), 'one-step')));
    expect(JSON.stringify(spec)).toBe(before);
  });
});

describe('info and result screens', () => {
  const run = (spec: ScreenSpec, preset: (typeof PRESET_IDS)[number] = 'large-simple') => ok(input(spec, preset)).plans;
  const infoCtx = (plans: readonly ScreenPlan[]) =>
    ctxFor(STEPS.info, plans, { originalFields: ['name', 'breakfast', 'accessibility'] });

  it('passes the compiler in every mode', () => {
    fc.assert(
      fc.property(presetArb, abilityArb, viewportArb, (preset, b, vp) => {
        const { plans } = ok(input(infoSpec(), preset, b, vp));
        for (const p of plans) expect(complaints(p, infoCtx(plans))).toEqual([]);
      }),
      { numRuns: 200 },
    );
  });

  it('is one page: heading, a text block per block in order, the counted disclosure, then buttons', () => {
    for (const preset of PRESET_IDS) {
      const plans = run(infoSpec(), preset);
      expect(plans).toHaveLength(1);
      expect(plans[0]?.page).toBeUndefined();
      expect(plans[0]?.nodes.map((n) => n.c)).toEqual([
        'ss-heading', 'ss-text-block', 'ss-text-block', 'ss-more-details', 'ss-button', 'ss-button',
      ]);
    }
  });

  it('long text goes under More details: moreDetails lists the paths, the node counts them with a bound token', () => {
    const [plan] = run(infoSpec());
    expect(plan?.moreDetails).toEqual(['get_room_details.accessibility']);
    const more = plan?.nodes.find((n) => n.c === 'ss-more-details');
    expect(more).toEqual({ c: 'ss-more-details', text: 'step.details.more', count: '$hidden.count', params: { N1: '$hidden.count' } });
  });

  it('a block may be a copy key with params or a data binding', () => {
    const blocks = run(infoSpec())[0]?.nodes.filter((n) => n.c === 'ss-text-block');
    expect(blocks?.[0]).toEqual({ c: 'ss-text-block', text: 'step.details.name', params: { N1: '$data.get_room_details.name' } });
    expect(blocks?.[1]).toEqual({ c: 'ss-text-block', text: '$data.get_room_details.breakfast' });
  });

  it('with no details there is no more-details node and moreDetails is empty', () => {
    const [plan] = run(infoPlain());
    expect(plan?.moreDetails).toEqual([]);
    expect(plan?.nodes.some((n) => n.c === 'ss-more-details')).toBe(false);
    expect(complaints(plan as ScreenPlan, infoCtx([plan as ScreenPlan])).filter((m) => !m.startsWith('I6'))).toEqual([]);
  });

  it('a result has no button unless it is given one, and passes the compiler', () => {
    const plans = run(resultSpec());
    expect(plans[0]?.nodes.map((n) => n.c)).toEqual(['ss-heading', 'ss-text-block']);
    const ctx = ctxFor(STEPS.result, plans, { originalFields: ['bookingId'] });
    expect(complaints(plans[0] as ScreenPlan, ctx)).toEqual([]);
  });

  it('never hides details: without ss-more-details the solve fails instead', () => {
    const components = new Set([...LIVE_CATALOG.components].filter((c) => c !== 'ss-more-details'));
    const r = solve({ ...input(infoSpec(), 'large-simple'), catalog: { ...LIVE_CATALOG, components } });
    expect(!r.ok && r.reason).toBe('no-component');
  });

  it('is a live check: a details path left out of moreDetails fails parity (I6)', () => {
    const [plan] = run(infoSpec());
    const hidden = { ...(plan as ScreenPlan), moreDetails: [] };
    expect(complaints(hidden, infoCtx([hidden])).some((m) => m.startsWith('I6'))).toBe(true);
  });
});

describe('action buttons', () => {
  const specs: [string, ScreenSpec][] = [
    ['form', { ...stepOf([field(0, 'text')]), secondary: [BUTTON.back, BUTTON.cancel] }],
    ['review', reviewSpec()],
    ['info', infoSpec({ secondary: [BUTTON.back, BUTTON.cancel] })],
  ];

  it.each(specs)('%s: exactly one primary, first among the buttons, secondaries after it in order', (_n, spec) => {
    fc.assert(
      fc.property(presetArb, (preset) => {
        for (const p of ok(input(spec, preset)).plans) {
          const bs = buttons(p);
          expect(bs.filter((b) => b.variant === 'primary')).toHaveLength(1);
          expect(bs[0]?.variant).toBe('primary');
          expect(bs.slice(1).map((b) => [b.label, b.variant])).toEqual(
            (spec.secondary ?? []).map((s) => [s.label, undefined]),
          );
        }
      }),
    );
  });

  it('a split step repeats back and cancel on every page', () => {
    const plans = ok(input(reviewSpec(), 'one-step')).plans;
    expect(plans.length).toBeGreaterThan(1);
    for (const p of plans) expect(buttons(p).map((b) => b.bind?.action).slice(-2)).toEqual(['$flow.back', '$flow.cancel']);
  });

  it('labels stay honest (I7): back and cancel carry their own action and nothing else does', () => {
    for (const [, spec] of specs.filter(([n]) => n !== 'form')) {
      const { plans } = ok(input(spec, 'one-step'));
      const ctx = spec.kind === 'review' ? reviewCtx(plans) : ctxFor(STEPS.info, plans, { originalFields: ['name', 'breakfast', 'accessibility'] });
      for (const p of plans) expect(complaints(p, ctx)).toEqual([]);
    }
    const swapped = reviewSpec({ secondary: [{ label: key('action.back.label'), action: '$flow.cancel' }] });
    const { plans } = ok(input(swapped, 'keyboard-fast'));
    expect(complaints(plans[0] as ScreenPlan, reviewCtx(plans)).some((m) => m.startsWith('I7'))).toBe(true);
  });

  it('the review group Change control is a secondary button bound to the change intent', () => {
    const [plan] = ok(input(reviewSpec(), 'keyboard-fast')).plans;
    const review = plan?.nodes.find((n) => n.c === 'ss-review');
    expect(review?.groups?.map((g) => g.change?.action)).toEqual(['$flow.change', '$flow.change', undefined]);
  });

  it('extra buttons make a screen taller, so a short viewport splits sooner or at the same place, never later', () => {
    const a = ok(input(stepOf([0, 1, 2, 3, 4, 5].map((i) => field(i, 'text'))), 'large-simple', 300, 320));
    const withExtra = ok(input({ ...stepOf([0, 1, 2, 3, 4, 5].map((i) => field(i, 'text'))), secondary: [BUTTON.back, BUTTON.cancel] }, 'large-simple', 300, 320));
    expect(withExtra.cost).toBeGreaterThanOrEqual(a.cost);
  });
});

describe('FieldSpec.vault is data classification only (R6)', () => {
  const flag = (f: FieldSpec, on: boolean): FieldSpec => (on ? { ...f, vault: true } : f);

  it('flagging fields never changes the plans, the target size or the plan cache key', () => {
    fc.assert(
      fc.property(fc.array(fc.boolean(), { minLength: 1, maxLength: 6 }), presetArb, viewportArb, (marks, preset, vp) => {
        const plain = stepOf(marks.map((_, i) => field(i, i % 2 === 0 ? 'text' : 'date')));
        const marked: StepSpec = { ...plain, fields: plain.fields.map((f, i) => flag(f, marks[i] === true)) };
        const a = input(plain, preset, 200, vp);
        const b = input(marked, preset, 200, vp);
        expect(ok(b)).toEqual(ok(a));
        expect(planKey(b)).toBe(planKey(a));
      }),
    );
  });

  it('is `true` or absent, never `false`', () => {
    // @ts-expect-error a field is in the vault or it is not flagged; `false` has no meaning
    const bad: FieldSpec = { ...field(0, 'text'), vault: false };
    expect(bad.vault).toBe(false);
  });
});

describe('more-details params (I4) on a form with many options', () => {
  const choice: FieldSpec = {
    name: 'room',
    kind: 'choice',
    label: key('field.room.label'),
    action: '$flow.choose',
    choice: {
      itemsFrom: '$data.search_rooms.rooms',
      card: { title: '$item.name', lines: [key('step.room.card.price')], button: key('action.choose.label') },
      row: { value: '$item.id', label: '$item.name' },
      n: 9,
      more: key('step.room.more'),
    },
  };
  const spec: StepSpec = { ...stepOf([choice]), step: 'choose_room', title: key('step.guest.title') };

  it('the cards "more" control binds its count token, so the compiler accepts the plan', () => {
    const { plans } = ok(input(spec, 'large-simple'));
    const more = plans[0]?.nodes.find((n) => n.c === 'ss-more-details');
    expect(more?.params).toEqual({ N1: '$hidden.count' });
    const step = { id: 'choose_room', kind: 'choose', options_from: 'search_rooms.rooms', field: 'room', next: 'review' } as const;
    for (const p of plans) expect(complaints(p, ctxFor(step, plans, { originalFields: ['room'] }))).toEqual([]);
  });

  it('a form with a secondary back button passes the compiler too', () => {
    const form: StepSpec = {
      ...stepOf([{ ...field(0, 'text'), name: 'guestNote', label: key('field.guestNote.label') }]),
      step: 'guest_details',
      title: key('step.guest.title'),
      submit: BUTTON.continue,
      secondary: [BUTTON.back],
    };
    const { plans } = ok(input(form, 'keyboard-fast'));
    expect(complaints(plans[0] as ScreenPlan, ctxFor(STEPS.collect, plans, { originalFields: ['guestNote'] }))).toEqual([]);
  });
});

describe('planKey covers the new kinds', () => {
  const key0 = (s: ScreenSpec) => planKey(input(s, 'one-step'));

  it('is stable for equal specs and differs when anything the solver reads differs', () => {
    expect(key0(reviewSpec())).toBe(key0(structuredClone(reviewSpec())));
    expect(key0(reviewSpec())).not.toBe(key0(infoSpec()));
    expect(key0(reviewSpec())).not.toBe(key0(reviewSpec({ groups: HOTEL_GROUPS.slice(0, 2) })));
    expect(key0(reviewSpec())).not.toBe(key0(reviewSpec({ secondary: [BUTTON.back] })));
    expect(key0(infoSpec())).not.toBe(key0(infoPlain()));
  });
});
