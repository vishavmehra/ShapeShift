// Independent check (B13, verifier). I3 and D-125 restated at the level of the whole flow, so they hold however the
// modes arrange the pages: lean (arrival, nights and guests on one page; the list that holds, D-156), large-simple,
// and one-step (the hold asked alone). Over the real hotel, every mode and any window height:
//   - every write and irreversible action of the flow is bound by exactly one button, on the LAST page of exactly one screen;
//   - never on an earlier page of a split screen (D-64);
//   - so a write can never sit behind a Continue (a Continue is bound to `$flow.continue`, not to the action).
// The screens are the shell's own (`createScreens`), so every plan has already passed checkPlan (I1 to I8) to be here.
// Negative: the predicate is run on pages rewritten the way a bug would write them, and must say so.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { priceFieldsOf } from '../../src/compile/schema-path';
import { initialState } from '../../src/flow/state';
import { createScreens } from '../../src/shell/screens';
import { deriveFor } from '../../src/shell/modes';
import type { Mode } from '../../src/shell/modes';
import type { ScreenPlan } from '../../src/types';
import { LIVE_CATALOG, liveValidators } from '../layout/screen-fixtures';
import { contracts } from '../../../../sites/hotel/backend/contracts.js';
import { hotelActions, hotelGraph } from './hotel';
import { basis, spec } from './real-hotel';

const MODES: readonly Mode[] = ['lean', 'large-simple', 'one-step'];
const graph = hotelGraph();
const WRITES = graph.steps.flatMap((s) => (s.kind === 'write' || s.kind === 'irreversible' ? [s.action] : []));
const quote = hotelActions.find((a) => a.name === 'quote_stay');
/** What I8 judges the review by: the site's own reviewDetails for the booking and the quote's price fields. */
const REVIEW = {
  reviewDetails: (contracts as unknown as Record<string, { reviewDetails?: string[] }>)['book_room']?.reviewDetails ?? [],
  aliases: { room: 'name', cancellation: 'cancellationTerm' },
  priceFields: priceFieldsOf(quote?.outputSchema as never),
};
const buttons = (page: ScreenPlan): string[] => page.nodes.flatMap((n) => (n.c === 'ss-button' && n.bind?.action !== undefined ? [String(n.bind.action)] : []));

/** Every screen of the flow in `mode` for a window `vp` tall, as a list of page lists; steps with no screen of their own are left out. */
async function screensOf(mode: Mode, vp: number): Promise<(readonly ScreenPlan[])[]> {
  const screens = createScreens({
    ...basis,
    spec,
    catalogView: LIVE_CATALOG,
    validatePlan: liveValidators.plan,
    viewportHeightPx: () => vp,
    review: (action) => (action === 'book_room' ? REVIEW : undefined),
  });
  const shown: (readonly ScreenPlan[])[] = [];
  for (const step of graph.steps) {
    const r = await screens(step, deriveFor(mode), initialState(graph));
    if (r.ok) shown.push(r.pages);
  }
  return shown;
}

/** What is wrong with where the flow's writes are bound; empty when nothing is. */
function problems(screens: readonly (readonly ScreenPlan[])[]): string[] {
  const out: string[] = [];
  for (const action of WRITES) {
    const bound = `$flow.${action}`;
    const onLast = screens.filter((pages) => buttons(pages.at(-1) as ScreenPlan).includes(bound)).length;
    const earlier = screens.reduce((n, pages) => n + pages.slice(0, -1).filter((p) => buttons(p).includes(bound)).length, 0);
    const total = screens.flatMap((pages) => pages.flatMap(buttons)).filter((a) => a === bound).length;
    if (onLast !== 1 || total !== 1) out.push(`${action}: bound on ${onLast} last page(s), ${total} time(s) in all`);
    if (earlier > 0) out.push(`${action}: bound on an earlier page of a split screen`);
  }
  return out;
}

describe('every write is bound once, on the last page of one screen, in every mode (positive)', () => {
  for (const mode of MODES) {
    it(`${mode}: at the window heights people have`, async () => {
      for (const vp of [1200, 844, 640, 480, 320]) expect(problems(await screensOf(mode, vp)), `${mode} ${vp}`).toEqual([]);
    });
  }

  it('at any window height, in any mode (property)', async () => {
    await fc.assert(
      fc.asyncProperty(fc.constantFrom(...MODES), fc.integer({ min: 240, max: 1400 }), async (mode, vp) => {
        expect(problems(await screensOf(mode, vp)), `${mode} ${vp}`).toEqual([]);
      }),
      { numRuns: 25 },
    );
  });

  it('the flow has the writes this test is about (guard against an empty loop)', () => {
    expect([...WRITES].sort()).toEqual(['book_room', 'hold_room']);
  });
});

describe('the predicate catches the faults it exists for (negative)', () => {
  const retarget = (screens: (readonly ScreenPlan[])[], from: string, to: string): (readonly ScreenPlan[])[] =>
    screens.map((pages) => pages.map((p) => ({ ...p, nodes: p.nodes.map((n) => (n.bind?.action === from ? { ...n, bind: { ...n.bind, action: to as never } } : n)) })));

  for (const mode of MODES) {
    it(`${mode}: a hold hidden behind Continue, a second hold, and no hold at all are all reported`, async () => {
      const screens = await screensOf(mode, 844);
      expect(problems(retarget(screens, '$flow.hold_room', '$flow.continue')).join(';')).toMatch(/hold_room: bound on 0 last page/);
      const first = screens.findIndex((pages) => pages.some((p) => buttons(p).includes('$flow.hold_room')));
      expect(first).toBeGreaterThanOrEqual(0);
      expect(problems([...screens, screens[first] as readonly ScreenPlan[]]).join(';')).toMatch(/hold_room: bound on 2 last page/);
      expect(problems(screens.filter((_, i) => i !== first)).join(';')).toMatch(/hold_room: bound on 0 last page/);
    });
  }

  it('a hold on an earlier page of a split screen is reported', async () => {
    const [form] = (await screensOf('one-step', 844)).filter((pages) => pages.some((p) => buttons(p).includes('$flow.hold_room'))) as (readonly ScreenPlan[])[];
    if (form === undefined) throw new Error('one-step has a screen that holds');
    const last = form[form.length - 1] as ScreenPlan;
    const split = [{ ...last, page: { index: 0, count: 2 } }, { ...last, page: { index: 1, count: 2 }, nodes: last.nodes.filter((n) => n.bind?.action !== '$flow.hold_room') }];
    expect(problems([split]).join(';')).toMatch(/hold_room: bound on an earlier page/);
  });
});
