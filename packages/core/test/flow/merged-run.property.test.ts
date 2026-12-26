// Independent check (B13, verifier). The first screen of the real hotel (arrival, nights, guests) in every mode and at any
// window height (D-156: layout/merge.ts, merge-solve.ts, flow/runs.ts). Whatever the shell merges:
//   - the fields on it are a PREFIX of the run, in order: nothing skipped, nothing reordered, none twice (I6);
//   - one-step keeps exactly one question, large-simple at most three (PR-04), lean any number up to the run;
//   - it is one page with one h1 and one primary button, which is the Continue (never a write);
//   - the steps it answers for are exactly the steps whose fields it shows (the compiler checks I6 over them).
// The pages come from the shell's own `createScreens`, so each has passed checkPlan (I1 to I8) to be here.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CHUNK_LIMIT_ONE } from '../../src/config/thresholds';
import { initialState } from '../../src/flow/state';
import { createScreens } from '../../src/shell/screens';
import { deriveFor } from '../../src/shell/modes';
import type { Mode } from '../../src/shell/modes';
import type { ScreenPlan } from '../../src/types';
import { LIVE_CATALOG, liveValidators } from '../layout/screen-fixtures';
import { hotelGraph } from './hotel';
import { basis, spec } from './real-hotel';

const graph = hotelGraph();
const RUN = ['checkIn', 'nights', 'guests'] as const;
const MODES: readonly Mode[] = ['lean', 'large-simple', 'one-step'];
const LIMIT: Record<Mode, number> = { lean: RUN.length, 'large-simple': 3, 'one-step': CHUNK_LIMIT_ONE };

async function first(mode: Mode, vp: number): Promise<readonly ScreenPlan[]> {
  const screens = createScreens({ ...basis, spec, catalogView: LIVE_CATALOG, validatePlan: liveValidators.plan, viewportHeightPx: () => vp });
  const r = await screens(graph.steps[0] as never, deriveFor(mode), initialState(graph));
  if (!r.ok) throw new Error(`${mode} at ${vp}: ${r.errors.map((e) => e.detail).join('; ')}`);
  return r.pages;
}
const shown = (pages: readonly ScreenPlan[]): string[] => pages.flatMap((p) => p.nodes.flatMap((n) => (n.bind?.field === undefined ? [] : [String(n.bind.field)])));

describe('the first screen of the booking asks a prefix of the run, once, in order (positive)', () => {
  it('in every mode at any window height (property)', async () => {
    await fc.assert(
      fc.asyncProperty(fc.constantFrom(...MODES), fc.integer({ min: 200, max: 1400 }), async (mode, vp) => {
        const pages = await first(mode, vp);
        const names = shown(pages);
        expect(names, `${mode} ${vp}`).toEqual(RUN.slice(0, names.length));
        expect(names.length, `${mode} ${vp}`).toBeGreaterThanOrEqual(1);
        expect(names.length, `${mode} ${vp}`).toBeLessThanOrEqual(LIMIT[mode]);
        if (mode === 'one-step') expect(names).toEqual(['checkIn']);
      }),
      { numRuns: 40 },
    );
  });

  it('when the whole run fits one page, that page has one h1 and one Continue that is no write', async () => {
    for (const mode of ['lean', 'large-simple'] as const) {
      const pages = await first(mode, 1200);
      expect(pages, mode).toHaveLength(1);
      const page = pages[0] as ScreenPlan;
      expect(page.nodes.filter((n) => n.c === 'ss-heading' && n.level === 1), mode).toHaveLength(1);
      const primaries = page.nodes.filter((n) => n.c === 'ss-button' && n.variant === 'primary');
      expect(primaries.map((n) => n.bind?.action), mode).toEqual(['$flow.continue']);
    }
  });

  it('lean puts the whole run on one page when the window is tall enough; one-step never does (the guard on the loop above)', async () => {
    expect(shown(await first('lean', 1200))).toEqual([...RUN]);
    expect(shown(await first('one-step', 1200))).toEqual(['checkIn']);
  });
});

describe('a screen that skipped or repeated a question would be seen (negative)', () => {
  const prefix = (names: string[]) => JSON.stringify(names) === JSON.stringify(RUN.slice(0, names.length));
  it.each([
    ['skips the middle', ['checkIn', 'guests']],
    ['reorders', ['nights', 'checkIn']],
    ['repeats', ['checkIn', 'checkIn', 'nights']],
    ['starts late', ['nights', 'guests']],
  ])('the prefix test refuses a screen that %s', (_name, names) => {
    expect(prefix(names)).toBe(false);
  });
});
