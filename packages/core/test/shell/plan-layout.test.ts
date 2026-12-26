// R-2 (technical-doc §6.1): the screen source leaves the solver's explanation with each page it returns, and the
// shell's start reads it for the page that was drawn. Real hotel, no browser. A page nothing solved here has none, and
// the report holds no measured value (R6: nothing finer than the screen already shows).
import { describe, expect, it } from 'vitest';
import { initialState } from '../../src/flow/state';
import { MODE_PRESET, deriveFor } from '../../src/shell/modes';
import { layoutOfPlan, noteLayout } from '../../src/shell/plan-layout';
import { createScreens } from '../../src/shell/screens';
import type { FlowStep, ScreenPlan } from '../../src/types';
import { hotelGraph } from '../flow/hotel';
import { basis, spec } from '../flow/real-hotel';
import { LIVE_CATALOG, liveValidators } from '../layout/screen-fixtures';

const lean = deriveFor('lean');
const preset = MODE_PRESET.lean;
const state = initialState(hotelGraph());
const stepOf = (id: string): FlowStep => hotelGraph().steps.find((s) => s.id === id) as FlowStep;
const screens = (shipped?: (step: string, d: unknown) => readonly ScreenPlan[] | undefined) =>
  createScreens({ ...basis, spec, catalogView: LIVE_CATALOG, validatePlan: liveValidators.plan, viewportHeightPx: () => 800, ...(shipped ? { shipped: shipped as never } : {}) });
const pagesOf = async (id: string, opts: { summary?: boolean } = {}): Promise<readonly ScreenPlan[]> => {
  const r = await screens()(stepOf(id), lean, state, opts);
  if (!r.ok) throw new Error(r.errors.map((e) => e.detail).join('; '));
  return r.pages;
};

describe('the layout half of "Why this screen"', () => {
  it('a live solve leaves its report on every page of the step, under the preset of the mode asked for', async () => {
    const pages = await pagesOf('guests');
    expect(pages.length).toBeGreaterThan(0);
    for (const page of pages) {
      const layout = layoutOfPlan(page, preset);
      expect(layout?.v).toBe(1);
      expect(layout?.preset).toBe(preset);
      expect(layout?.classId).toBe(lean.classId);
      expect(layout?.pages).toBe(pages.length);
      expect(layout?.target.px).toBeGreaterThanOrEqual(layout?.target.floorPx ?? Infinity);
    }
  });

  it('is built when asked, so the same page is explained for the mode it is then shown in', async () => {
    const [page] = await pagesOf('guests');
    expect(page && layoutOfPlan(page, 'large-simple')?.preset).toBe('large-simple');
    expect(page && layoutOfPlan(page, preset)?.preset).toBe(preset);
  });

  it('a page with an error summary, a merged run and the room page are all explained', async () => {
    for (const [id, opts] of [['guests', { summary: true }], ['dates', {}], ['choose_room', {}]] as const) {
      const pages = await pagesOf(id, opts);
      expect(pages.every((p) => layoutOfPlan(p, preset) !== undefined), id).toBe(true);
    }
  });

  it('a layout the build searched was not solved here, so it has no report', async () => {
    const shipped = (await pagesOf('guests')).map((p) => ({ ...p, source: 'shipped' as const }));
    const r = await screens(() => shipped)(stepOf('guests'), lean, state);
    expect(r.ok).toBe(true);
    expect(r.ok && r.pages.every((p) => layoutOfPlan(p, preset) === undefined)).toBe(true);
  });

  it('a page nobody solved, and a copy of one that was, have none (the report belongs to the page object)', async () => {
    const [page] = await pagesOf('guests');
    expect(page && layoutOfPlan({ ...page }, preset)).toBeUndefined();
  });

  it('a report that cannot be built is no report, and the screen is shown all the same', async () => {
    const [page] = await pagesOf('guests');
    if (page === undefined) throw new Error('no page');
    const lone = { ...page };
    noteLayout([lone], {} as never, {} as never);
    expect(layoutOfPlan(lone, preset)).toBeUndefined();
  });

  it('holds no Fitts value and no profile value (R6): only what the screen already shows', async () => {
    const [page] = await pagesOf('guests');
    const layout = page && layoutOfPlan(page, preset);
    expect(layout && Object.keys(layout).sort()).toEqual(['chunkLimit', 'classId', 'estimateS', 'pages', 'preset', 'rejected', 'step', 'structural', 'target', 'v']);
    expect(layout && Object.keys(layout.target).sort()).toEqual(['floorFrom', 'floorPx', 'gapPx', 'pointer', 'px']);
    expect(JSON.stringify(layout)).not.toMatch(/fitts|slope|intercept|bBin|errorRate|needs|profile|ability/i);
  });
});
