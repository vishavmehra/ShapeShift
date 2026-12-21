// The plan side of the hold warning (WCAG 2.2.1 Timing Adjustable, flow.md S-54): while a hold is
// live every screen of every step carries a status line and a "More time" button, in the same
// place in every mode, and the compiler still accepts the plan (I1-I8). When no hold is live the
// plans are exactly what they were before.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { checkPlan } from '../../src/compile/check-plan';
import { D34_ROUTE } from '../../src/compile/invariants/commitment';
import { planKey } from '../../src/layout/cache';
import { solve } from '../../src/layout/solver';
import type { HoldSpec, ScreenSpec, SolveInput, Solved } from '../../src/layout/spec';
import { PRESET_IDS } from '../../src/types';
import type { FlowStep, ScreenNode, ScreenPlan } from '../../src/types';
import { key } from '../compile/fixtures';
import { derivedFor, field, stepOf, viewportArb } from './fixtures';
import {
  BUTTON, HOLD, HOLD_DIRECT, LIVE_CATALOG, REVIEW_CONTEXT, REVIEW_DETAILS, STEPS, ctxFor, infoSpec, liveValidators, reviewSpec,
} from './screen-fixtures';

type Preset = (typeof PRESET_IDS)[number];
const presetArb = fc.constantFrom(...PRESET_IDS);

const form = (n: number): ScreenSpec => ({
  ...stepOf(Array.from({ length: n }, (_, i) => ({ ...field(i, 'text'), name: i === 0 ? 'guestNote' : `f${i}`, label: key('field.guestNote.label') }))),
  step: 'guest_details',
  title: key('step.guest.title'),
  submit: BUTTON.continue,
  secondary: [BUTTON.back],
});
const SPECS: readonly [string, ScreenSpec, FlowStep][] = [
  ['form', form(1), STEPS.collect],
  ['review', reviewSpec(), STEPS.review],
  ['info', infoSpec(), STEPS.info],
];
const specArb = fc.constantFrom(...SPECS);

const input = (step: ScreenSpec, preset: Preset, hold?: HoldSpec, viewportHeightPx = 800, b = 200): SolveInput => ({
  step,
  derived: derivedFor(preset, b),
  catalog: LIVE_CATALOG,
  viewportHeightPx,
  ...(hold === undefined ? {} : { hold }),
});
const ok = (i: SolveInput): Solved => {
  const r = solve(i);
  if (!r.ok) throw new Error(`solve failed: ${r.reason} ${r.detail ?? ''}`);
  return r.value;
};
const isMore = (n: ScreenNode): boolean => n.c === 'ss-button' && n.bind?.action === HOLD.more.action;
const isStatus = (n: ScreenNode): boolean => n.c === 'ss-text-block' && n.text === HOLD.status.text;
/** A plan with the hold's two nodes taken out. */
const withoutHold = (p: ScreenPlan): ScreenPlan => ({ ...p, nodes: p.nodes.filter((n) => !isMore(n) && !isStatus(n)) });
const complaints = (p: ScreenPlan, ctx: ReturnType<typeof ctxFor>): string[] => {
  const r = checkPlan(p, liveValidators.plan, ctx);
  return r.ok ? [] : r.errors.map((e) => e.detail);
};
const ctxOf = (step: FlowStep, plans: readonly ScreenPlan[], over = {}) =>
  ctxFor(step, plans, {
    ...(step.kind === 'review' ? { review: REVIEW_CONTEXT, originalFields: REVIEW_DETAILS.map((k) => (k === 'cancellation' ? 'cancellationTerm' : k)) } : {}),
    ...(step.kind === 'info' ? { originalFields: ['name', 'breakfast', 'accessibility'] } : {}),
    ...(step.kind === 'collect' ? { originalFields: ['guestNote'] } : {}),
    ...over,
  });

describe('the hold nodes appear exactly when a hold is live', () => {
  it('once per page: one status line and one More time button, and none when no hold is live', () => {
    fc.assert(
      fc.property(specArb, presetArb, viewportArb, fc.boolean(), ([, spec], preset, vp, live) => {
        const { plans } = ok(input(spec, preset, live ? HOLD : undefined, vp));
        for (const p of plans) {
          expect(p.nodes.filter(isStatus)).toHaveLength(live ? 1 : 0);
          expect(p.nodes.filter(isMore)).toHaveLength(live ? 1 : 0);
        }
      }),
      { numRuns: 300 },
    );
  });

  it('the status carries the hold copy key and the expiry binding; the button the extend intent', () => {
    const [plan] = ok(input(infoSpec(), 'large-simple', HOLD)).plans;
    expect(plan?.nodes.find(isStatus)).toEqual({ c: 'ss-text-block', text: 'hold.until', params: { D1: '$data.hold_room.expiresAt' } });
    expect(plan?.nodes.find(isMore)).toEqual({ c: 'ss-button', label: 'hold.more', bind: { action: '$flow.extend' } });
  });

  it('every page of a split step has it, so the warning is never one page away', () => {
    const { plans } = ok(input(reviewSpec(), 'one-step', HOLD));
    expect(plans.length).toBeGreaterThan(1);
    for (const p of plans) expect([p.nodes.filter(isStatus).length, p.nodes.filter(isMore).length]).toEqual([1, 1]);
  });

  it('a catalog that cannot show the status fails the solve; it never drops the warning', () => {
    const components = new Set([...LIVE_CATALOG.components].filter((c) => c !== 'ss-text-block'));
    const r = solve({ ...input(form(2), 'keyboard-fast', HOLD), catalog: { ...LIVE_CATALOG, components } });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.reason).toBe('no-component');
  });
});

describe('placement is the same in every mode', () => {
  it('right after the h1 and in the same order, on every page, for any step, mode and viewport', () => {
    fc.assert(
      fc.property(specArb, presetArb, viewportArb, fc.double({ min: 0, max: 1500, noNaN: true }), ([, spec], preset, vp, b) => {
        for (const p of ok(input(spec, preset, HOLD, vp, b)).plans) {
          expect(p.nodes[0]).toMatchObject({ c: 'ss-heading', level: 1 });
          expect(isStatus(p.nodes[1] as ScreenNode)).toBe(true);
          expect(isMore(p.nodes[2] as ScreenNode)).toBe(true);
        }
      }),
      { numRuns: 300 },
    );
  });

  it('adds those two nodes and changes nothing else: same pages, same target, same cost', () => {
    fc.assert(
      fc.property(specArb, presetArb, viewportArb, fc.double({ min: 0, max: 1500, noNaN: true }), ([, spec], preset, vp, b) => {
        const plain = ok(input(spec, preset, undefined, vp, b));
        const held = ok(input(spec, preset, HOLD, vp, b));
        expect(held.plans.map(withoutHold)).toEqual(plain.plans);
        expect([held.targetPx, held.cost]).toEqual([plain.targetPx, plain.cost]);
      }),
      { numRuns: 300 },
    );
  });
});

describe('a reachable target', () => {
  it('More time is an ordinary ss-button, so it has the solver-sized target of every other button', () => {
    for (const preset of PRESET_IDS) {
      const held = ok(input(form(3), preset, HOLD));
      expect(held.targetPx).toBe(ok(input(form(3), preset)).targetPx);
      for (const p of held.plans) {
        const more = p.nodes.find(isMore);
        expect(more?.c).toBe('ss-button');
        expect(more?.fullWidth).toBeUndefined();
      }
    }
  });

  it('is secondary: a screen still has exactly one primary action, and it is not More time', () => {
    for (const [, spec] of SPECS) {
      for (const preset of PRESET_IDS) {
        for (const p of ok(input(spec, preset, HOLD)).plans) {
          const primary = p.nodes.filter((n) => n.c === 'ss-button' && n.variant === 'primary');
          expect(primary).toHaveLength(1);
          expect(p.nodes.find(isMore)?.variant).toBeUndefined();
        }
      }
    }
  });
});

describe('the compiler still accepts every plan (I1-I8)', () => {
  it('with More time as the extend intent, for any step, mode and viewport', () => {
    fc.assert(
      fc.property(specArb, presetArb, viewportArb, ([, spec, step], preset, vp) => {
        const { plans } = ok(input(spec, preset, HOLD, vp));
        for (const p of plans) expect(complaints(p, ctxOf(step, plans))).toEqual([]);
      }),
      { numRuns: 300 },
    );
  });

  it('bound straight to the registered write, only an unsplit step passes: why More time is an intent', () => {
    // I3 keeps a write off every page but the last, yet the warning must be on every page.
    const alsoOwned = (step: FlowStep) => ({ commitment: { step, routeOf: D34_ROUTE, alsoOwned: new Set(['extend_hold']) } });
    for (const [name, spec, step] of SPECS.filter(([n]) => n !== 'review')) {
      const { plans } = ok(input(spec, 'keyboard-fast', HOLD_DIRECT));
      expect([name, plans.length, ...complaints(plans[0] as ScreenPlan, ctxOf(step, plans, alsoOwned(step)))]).toEqual([name, 1]);
    }
    const { plans } = ok(input(reviewSpec(), 'one-step', HOLD_DIRECT));
    const first = complaints(plans[0] as ScreenPlan, ctxOf(STEPS.review, plans, alsoOwned(STEPS.review)));
    expect(first).toEqual(['I3: node 2 (write): action bound before the last page of its step']);
    // The intent has no such problem on any page.
    const viaIntent = ok(input(reviewSpec(), 'one-step', HOLD)).plans;
    for (const p of viaIntent) expect(complaints(p, ctxOf(STEPS.review, viaIntent))).toEqual([]);
  });

  it('is a live check: the compiler refuses a hold control that breaks a rule', () => {
    // I3: the registered write offered on a step that was not told it may.
    const direct = ok(input(infoSpec(), 'keyboard-fast', HOLD_DIRECT)).plans;
    expect(complaints(direct[0] as ScreenPlan, ctxOf(STEPS.info, direct)).some((m) => m.startsWith('I3'))).toBe(true);
    // I7: a label that belongs to a different action.
    const swapped = ok(input(infoSpec(), 'keyboard-fast', { ...HOLD, more: { label: key('hold.more.direct'), action: HOLD.more.action } })).plans;
    expect(complaints(swapped[0] as ScreenPlan, ctxOf(STEPS.info, swapped)).some((m) => m.startsWith('I7'))).toBe(true);
    // I2: an intent nobody registered.
    const unknown = ok(input(infoSpec(), 'keyboard-fast', { ...HOLD, more: { ...HOLD.more, action: '$flow.stretch' } })).plans;
    expect(complaints(unknown[0] as ScreenPlan, ctxOf(STEPS.info, unknown)).some((m) => m.startsWith('I2'))).toBe(true);
  });

  it('keeps the commit on the last page of a split review', () => {
    const { plans } = ok(input(reviewSpec(), 'one-step', HOLD));
    plans.forEach((p, i) => {
      const actions = p.nodes.map((n) => n.bind?.action);
      expect(actions.includes('$flow.book_room')).toBe(i === plans.length - 1);
    });
  });
});

describe('the plan cache and determinism', () => {
  it('keys a hold apart from none, and one hold apart from another', () => {
    const plain = planKey(input(infoSpec(), 'one-step'));
    expect(planKey(input(infoSpec(), 'one-step', HOLD))).not.toBe(plain);
    expect(planKey(input(infoSpec(), 'one-step', HOLD))).toBe(planKey(input(infoSpec(), 'one-step', structuredClone(HOLD))));
    expect(planKey(input(infoSpec(), 'one-step', HOLD_DIRECT))).not.toBe(planKey(input(infoSpec(), 'one-step', HOLD)));
  });

  it('is deterministic and does not mutate the hold', () => {
    const before = JSON.stringify(HOLD);
    expect(ok(input(form(4), 'one-step', HOLD))).toEqual(ok(input(form(4), 'one-step', structuredClone(HOLD))));
    expect(JSON.stringify(HOLD)).toBe(before);
  });
});
