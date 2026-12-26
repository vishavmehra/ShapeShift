// T-664: a layout the build searched for the visitor's niche is used for a plain screen, and ONLY then. It still goes
// through checkPlan (a shipped plan that breaks an invariant is refused like any other), and a screen with an error summary,
// a hold line, or that is part of a run or the room page is solved live. Real hotel, no browser.
import { describe, expect, it, vi } from 'vitest';
import { initialState } from '../../src/flow/state';
import { createScreens } from '../../src/shell/screens';
import { deriveFor } from '../../src/shell/modes';
import type { FlowStep, ScreenPlan } from '../../src/types';
import { LIVE_CATALOG, liveValidators } from '../layout/screen-fixtures';
import { hotelGraph } from '../flow/hotel';
import { basis, spec } from '../flow/real-hotel';

const lean = deriveFor('lean');
const state = initialState(hotelGraph());
const stepOf = (id: string): FlowStep => hotelGraph().steps.find((s) => s.id === id) as FlowStep;
const screens = (shipped?: (step: string, d: unknown) => readonly ScreenPlan[] | undefined) =>
  createScreens({ ...basis, spec, catalogView: LIVE_CATALOG, validatePlan: liveValidators.plan, viewportHeightPx: () => 800, ...(shipped ? { shipped: shipped as never } : {}) });
const live = async (id: string): Promise<readonly ScreenPlan[]> => {
  const r = await screens()(stepOf(id), lean, state);
  if (!r.ok) throw new Error(r.errors.map((e) => e.detail).join('; '));
  return r.pages;
};

describe('shipped layouts in the screen pipeline', () => {
  it('uses the shipped pages of a plain screen, asked by step and by the visitor\'s derived presentation', async () => {
    const pages = await live('guests');
    const shipped = vi.fn<(step: string, d: unknown) => readonly ScreenPlan[]>(() => pages.map((p) => ({ ...p, source: 'shipped' as const })));
    const r = await screens(shipped)(stepOf('guests'), lean, state);
    expect(r.ok && r.pages.map((p) => p.source)).toEqual(pages.map(() => 'shipped'));
    expect(shipped).toHaveBeenCalledTimes(1);
    expect(shipped.mock.calls[0]?.[0]).toBe('guests');
    expect(shipped.mock.calls[0]?.[1]).toBe(lean);
  });

  it('solves live when the site ships nothing for the niche', async () => {
    const r = await screens(() => undefined)(stepOf('guests'), lean, state);
    expect(r.ok && r.pages).toEqual(await live('guests'));
  });

  it('still checks a shipped plan: one that drops what the step asked is refused, never shown', async () => {
    const pages = await live('guests');
    const hollow = pages.map((p) => ({ ...p, nodes: p.nodes.filter((n) => n.bind?.field === undefined) }));
    const r = await screens(() => hollow)(stepOf('guests'), lean, state);
    expect(r.ok).toBe(false);
  });

  it('is not asked for a screen with an error summary, a hold line, a run or the room page', async () => {
    const shipped = vi.fn<(step: string, d: unknown) => readonly ScreenPlan[] | undefined>(() => undefined);
    const s = screens(shipped);
    await s(stepOf('guests'), lean, state, { summary: true });
    expect(shipped).not.toHaveBeenCalled(); // the summary heading is added to a live plan
    await s(stepOf('dates'), lean, state); // the start of the stay run
    await s(stepOf('choose_room'), lean, state); // the lean room page
    expect(shipped).not.toHaveBeenCalled();
  });
});
