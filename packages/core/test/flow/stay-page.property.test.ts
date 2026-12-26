// Independent check (B13, verifier). The lean room page (D-156: flow/stay.ts, layout/compose.ts) over the real hotel, at
// any window height: the page that holds and the page that asks the guest's details under the held room.
//   - each is ONE page with ONE h1 (the room details come in a level-2 heading, never a second h1);
//   - the hold is bound once, on the list page, and is gone from the details page (I3);
//   - the details come before the first question, are counted under More details, and every field of both steps
//     the page answers for is on it exactly once (I6);
//   - negative: take any field, or the counted More details, off the composed page and I6 says so.
// The pages come from the shell's own `createScreens`, so each has passed checkPlan (I1 to I8) to be here.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { checkParity } from '../../src/compile/invariants/parity';
import { originalFields } from '../../src/flow/original-fields';
import { initialState } from '../../src/flow/state';
import { deriveFor } from '../../src/shell/modes';
import { createScreens } from '../../src/shell/screens';
import type { ScreenNode, ScreenPlan } from '../../src/types';
import { LIVE_CATALOG, liveValidators } from '../layout/screen-fixtures';
import { hotelActions, hotelGraph } from './hotel';
import { basis, spec } from './real-hotel';

const graph = hotelGraph();
const lean = deriveFor('lean');
const step = (id: string) => graph.steps.find((s) => s.id === id) as NonNullable<ReturnType<typeof graph.steps.find>>;

async function pagesOf(id: string, vp: number): Promise<readonly ScreenPlan[]> {
  const screens = createScreens({ ...basis, spec, catalogView: LIVE_CATALOG, validatePlan: liveValidators.plan, viewportHeightPx: () => vp });
  const r = await screens(step(id), lean, initialState(graph));
  if (!r.ok) throw new Error(`${id} at ${vp}: ${r.errors.map((e) => e.detail).join('; ')}`);
  return r.pages;
}
const levels = (p: ScreenPlan): number[] => p.nodes.flatMap((n) => (n.c === 'ss-heading' ? [Number(n.level)] : []));
const actions = (p: ScreenPlan): string[] => p.nodes.flatMap((n) => (n.c === 'ss-button' && n.bind?.action !== undefined ? [String(n.bind.action)] : []));
const fieldNodes = (p: ScreenPlan): ScreenNode[] => p.nodes.filter((n) => n.bind?.field !== undefined);
const WINDOW = fc.integer({ min: 240, max: 1400 });

describe('the lean page that holds (positive)', () => {
  it('is one page with one h1, one list of rooms, and the hold as its one write', async () => {
    await fc.assert(
      fc.asyncProperty(WINDOW, async (vp) => {
        const pages = await pagesOf('choose_room', vp);
        expect(pages).toHaveLength(1);
        const page = pages[0] as ScreenPlan;
        expect(levels(page).filter((l) => l === 1)).toHaveLength(1);
        expect(fieldNodes(page).map((n) => n.bind?.field)).toEqual(['room']);
        expect(actions(page).filter((a) => a === '$flow.hold_room')).toHaveLength(1);
        expect(actions(page)).not.toContain('$flow.continue');
      }),
      { numRuns: 20 },
    );
  });
});

describe('the lean page that asks the details under the held room (positive)', () => {
  it('is one page, one h1, the details before the first question, and no hold left', async () => {
    await fc.assert(
      fc.asyncProperty(WINDOW, async (vp) => {
        const pages = await pagesOf('guest_details', vp);
        expect(pages).toHaveLength(1);
        const page = pages[0] as ScreenPlan;
        expect(levels(page).filter((l) => l === 1)).toHaveLength(1);
        expect(levels(page).filter((l) => l === 2).length).toBeGreaterThanOrEqual(1);
        const firstQuestion = page.nodes.findIndex((n) => n.bind?.field !== undefined);
        const detailsHeading = page.nodes.findIndex((n) => n.c === 'ss-heading' && n.level === 2);
        expect(detailsHeading).toBeGreaterThan(0);
        expect(detailsHeading).toBeLessThan(firstQuestion);
        expect(actions(page)).not.toContain('$flow.hold_room');
        expect(actions(page)).toContain('$flow.continue');
        expect(page.moreDetails.length).toBeGreaterThan(0);
        expect(page.nodes.some((n) => n.c === 'ss-more-details')).toBe(true);
      }),
      { numRuns: 20 },
    );
  });

  /** The names the page answers for: its own step's fields and the details step it shows (stay-pages.ts). */
  const owed = (): string[] =>
    ['guest_details', 'room_details'].flatMap((id) => {
      const o = originalFields(id, { graph, actions: hotelActions });
      if (!o.ok) throw new Error(o.errors.map((e) => e.detail).join('; '));
      return [...o.fields];
    });

  it('every field of both steps is on it, once: the compiler agrees at every height (I6)', async () => {
    await fc.assert(
      fc.asyncProperty(WINDOW, async (vp) => {
        const page = (await pagesOf('guest_details', vp))[0] as ScreenPlan;
        expect(checkParity(page, { originalFields: owed() }).ok).toBe(true);
        const names = fieldNodes(page).map((n) => String(n.bind?.field));
        expect(new Set(names).size).toBe(names.length);
        expect(names).toEqual(expect.arrayContaining(['guestName', 'guestEmail']));
      }),
      { numRuns: 20 },
    );
  });
});

describe('take something off the composed page and I6 says so (negative)', () => {
  it('each question, and the counted More details, are missed when they are not there', async () => {
    const page = (await pagesOf('guest_details', 844))[0] as ScreenPlan;
    const original = (() => {
      const o = ['guest_details', 'room_details'].flatMap((id) => {
        const r = originalFields(id, { graph, actions: hotelActions });
        return r.ok ? [...r.fields] : [];
      });
      return o;
    })();
    expect(checkParity(page, { originalFields: original }).ok).toBe(true); // the guard: the unbroken page passes
    for (const field of fieldNodes(page)) {
      const broken = { ...page, nodes: page.nodes.filter((n) => n !== field) };
      const r = checkParity(broken, { originalFields: original });
      expect(r.ok, `without ${String(field.bind?.field)}`).toBe(false);
    }
    const uncounted = { ...page, nodes: page.nodes.filter((n) => n.c !== 'ss-more-details') };
    expect(checkParity(uncounted, { originalFields: original }).ok).toBe(false);
  });
});
