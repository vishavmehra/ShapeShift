// D-125: a collect, choose or info screen whose next step is a write or irreversible one binds its primary
// button to that action, labelled by the site (`submit[step]`). "Continue" never commits: with no label the
// build fails. Proven on the real hotel (room_details leads into the hold), on rewired graphs, and by the
// compiler's own I7 and I3 over the solver's pages in every mode.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { checkPlan } from '../../src/compile/check-plan';
import { originalFields } from '../../src/flow/original-fields';
import { initialState } from '../../src/flow/state';
import { buildStepSpec } from '../../src/flow/step-spec';
import type { SpecCopy, StepSpecContext } from '../../src/flow/step-spec';
import { planContextFor } from '../../src/shell/plan-context';
import { deriveFor } from '../../src/shell/modes';
import type { Mode } from '../../src/shell/modes';
import type { CopyKey, FlowGraph, FlowStep, ScreenPlan } from '../../src/types';
import { liveValidators } from '../layout/screen-fixtures';
import { hotelActions, hotelGraph } from './hotel';
import { basis, copy, hasCopy, screensFor, spec, withoutStay } from './real-hotel';

const HOLD_LABEL = 'action.hold.label' as CopyKey; // "Hold this room", boundTo hold_room
const BOOK_LABEL = 'action.book_room.commit' as CopyKey; // the review's label for book_room
const build = (id: string, graph: FlowGraph, copySpec: SpecCopy = spec) => {
  const ctx: StepSpecContext = { graph, actions: hotelActions, copy: copySpec, hasCopy };
  return buildStepSpec(id, ctx);
};
const submitOf = (id: string, graph: FlowGraph, copySpec: SpecCopy = spec): { label: string; action: string } | string => {
  const r = build(id, graph, copySpec);
  if (!r.ok) return r.errors.map((e) => e.detail).join('; ');
  if (!('submit' in r.spec) || r.spec.submit === undefined) return 'no submit';
  return { label: r.spec.submit.label, action: r.spec.submit.action };
};
/** The hotel flow with one step's `next` pointed somewhere else (the steps may not be a valid flow; the adapter only reads them). */
function rewire(id: string, next: string): FlowGraph {
  const g = hotelGraph();
  return { ...g, steps: g.steps.map((s) => (s.id === id ? ({ ...s, next } as FlowStep) : s)) };
}
const withSubmit = (id: string, key: CopyKey): SpecCopy => ({ ...spec, submit: { ...spec.submit, [id]: key } });
const withoutSubmit = (id: string): SpecCopy => {
  const submit = { ...spec.submit };
  delete submit[id];
  return { ...spec, submit };
};

describe('the real hotel: room_details leads into the hold', () => {
  it('its primary button is the write, labelled by the site, not Continue', () => {
    const got = submitOf('room_details', hotelGraph());
    expect(got).toEqual({ label: spec.submit?.['room_details'], action: '$flow.hold_room' });
    expect(copy.entries.get(HOLD_LABEL)?.boundTo).toBe('hold_room');
  });

  it('without that label the build fails and names the step and the action', () => {
    expect(submitOf('room_details', hotelGraph(), withoutSubmit('room_details'))).toMatch(/room_details leads into hold_room: it needs a submit label, bound to hold_room/);
  });

  it('every other screen of the hotel keeps its Continue; the review keeps its commit', () => {
    for (const id of ['dates', 'nights', 'guests', 'choose_room', 'guest_details']) {
      expect(submitOf(id, hotelGraph()), id).toMatchObject({ action: '$flow.continue' });
    }
    expect(submitOf('review', hotelGraph())).toMatchObject({ action: '$flow.book_room' });
  });
});

describe('a form or info step leading into a write or an irreversible step', () => {
  it.each([
    ['a collect step into a write', 'nights', 'hold', HOLD_LABEL, '$flow.hold_room'],
    ['a choose step into a write', 'choose_room', 'hold', HOLD_LABEL, '$flow.hold_room'],
    ['a collect step into an irreversible step', 'guest_details', 'commit', BOOK_LABEL, '$flow.book_room'],
    ['an info step into an irreversible step', 'room_details', 'commit', BOOK_LABEL, '$flow.book_room'],
  ])('%s binds the action and takes the site label', (_n, id, next, key, action) => {
    expect(submitOf(id, rewire(id, next), withSubmit(id, key))).toEqual({ label: key, action });
  });

  it('and with no label is a build error, never a Continue that commits', () => {
    expect(submitOf('nights', rewire('nights', 'hold'), withoutSubmit('nights'))).toMatch(/nights leads into hold_room: it needs a submit label/);
    expect(submitOf('guest_details', rewire('guest_details', 'commit'), withoutSubmit('guest_details'))).toMatch(/guest_details leads into book_room: it needs a submit label/);
  });

  it('property: the primary is Continue exactly when the next step is neither a write nor an irreversible one', () => {
    const graph = hotelGraph();
    const screens = graph.steps.filter((s) => s.kind === 'collect' || s.kind === 'choose' || s.kind === 'info').map((s) => s.id);
    const targets = graph.steps.map((s) => s.id);
    fc.assert(
      fc.property(fc.constantFrom(...screens), fc.constantFrom(...targets), (id, next) => {
        const g = rewire(id, next);
        const target = g.steps.find((s) => s.id === next);
        const leads = target?.kind === 'write' || target?.kind === 'irreversible';
        const got = submitOf(id, g, withSubmit(id, HOLD_LABEL));
        expect(typeof got === 'string' ? got : got.action).toBe(leads && target ? `$flow.${target.action}` : '$flow.continue');
      }),
      { numRuns: 300 },
    );
  });
});

// ---- through the solver and every invariant, in every mode ---------------------------------------------

const MODES: readonly Mode[] = ['lean', 'large-simple', 'one-step'];
const step = hotelGraph().steps.find((s) => s.id === 'room_details') as FlowStep;
// The details screen with its hold button: the hotel as a site without the lean room page (stay.test.ts has the page that holds from the list).
async function pagesOf(mode: Mode, viewport: number): Promise<readonly ScreenPlan[]> {
  const r = await screensFor(viewport, undefined, withoutStay())(step, deriveFor(mode), initialState(hotelGraph()));
  if (!r.ok) throw new Error(r.errors.map((e) => e.detail).join('; '));
  return r.pages;
}
const buttons = (page: ScreenPlan) => page.nodes.filter((n) => n.c === 'ss-button').map((n) => n.bind?.action);

describe('room_details through the solver and I1 to I8', () => {
  for (const mode of MODES) {
    it(`${mode}: accepted at every window height; the hold button is the write, on the last page only`, async () => {
      for (const vp of [844, 480, 320]) {
        const pages = await pagesOf(mode, vp);
        // One-step asks the hold alone, on a screen after this one (below): this one says Continue.
        const action = mode === 'one-step' ? '$flow.continue' : '$flow.hold_room';
        const bound = pages.map((p) => buttons(p).filter((a) => a === action).length);
        expect(bound.reduce((a, b) => a + b, 0), `${mode} ${vp}`).toBe(1);
        expect(bound[pages.length - 1], `${mode} ${vp}`).toBe(1);
        expect(pages.flatMap(buttons), `${mode} ${vp}`).not.toContain(mode === 'one-step' ? '$flow.hold_room' : '$flow.continue');
      }
    });
  }

  it('one-step: the hold is asked alone, on its own screen with one button that is the write; accepted at every window height (I1 to I8)', async () => {
    const hold = hotelGraph().steps.find((s) => s.id === 'hold') as FlowStep;
    for (const vp of [844, 480, 320]) {
      const r = await screensFor(vp, undefined, withoutStay())(hold, deriveFor('one-step'), initialState(hotelGraph()));
      if (!r.ok) throw new Error(r.errors.map((e) => e.detail).join('; '));
      expect(r.pages).toHaveLength(1);
      expect(r.pages.flatMap(buttons), `${vp}`).toEqual(['$flow.hold_room', '$flow.back']);
    }
    // Lean and large-simple have no screen for it.
    for (const mode of ['lean', 'large-simple'] as const) {
      const r = await screensFor(844, undefined, withoutStay())(hold, deriveFor(mode), initialState(hotelGraph()));
      expect(r.ok, mode).toBe(false);
    }
  });

  /** The compiler's verdict on pages, optionally after a rewrite of one binding or label (the mutation). */
  async function verdict(rewrite: (n: ScreenPlan['nodes'][number]) => ScreenPlan['nodes'][number]): Promise<string[]> {
    const pages = (await pagesOf('lean', 844)).map((p) => ({ ...p, nodes: p.nodes.map(rewrite) }));
    const original = originalFields('room_details', { graph: basis.graph, actions: basis.contracts });
    if (!original.ok) throw new Error('originalFields');
    const ctx = planContextFor(step, original.fields, basis, pages);
    return pages.flatMap((p) => {
      const r = checkPlan(p, liveValidators.plan, ctx);
      return r.ok ? [] : r.errors.map((e) => e.detail);
    });
  }
  const same = <T>(n: T): T => n;

  it('as built, every invariant holds', async () => {
    expect(await verdict(same)).toEqual([]);
  });

  it('mutation: the hold label on a Continue binding fails I7 (a label belongs to its own action)', async () => {
    const out = await verdict((n) => (n.c === 'ss-button' && n.bind?.action === '$flow.hold_room' ? { ...n, bind: { action: '$flow.continue' as never } } : n));
    expect(out.join('\n')).toMatch(/I7.*label belongs to a different action than its control/);
  });

  it('mutation: the generic Continue label on the write binding fails I7', async () => {
    const out = await verdict((n) => (n.c === 'ss-button' && n.bind?.action === '$flow.hold_room' ? { ...n, label: 'action.continue.label' as CopyKey } : n));
    expect(out.join('\n')).toMatch(/I7.*label belongs to a different action than its control/);
  });
});
