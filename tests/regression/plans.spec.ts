/**
 * Pinned screen plans for the hotel booking, per mode and viewport width (docs/testing.md §9). Each case drives the whole
 * booking and writes every screen it shows as text (support/plan.ts) into one file; the next run must match it byte for
 * byte. The clock is pinned (hotel "today" and the 10 minute hold), the data is the seeded demo store, the time zone and the
 * locale are fixed in the config. Two viewports: 844 x 390 (a phone on its side: short, so the solver splits steps into
 * parts) and 480 x 800 (a phone upright, narrow).
 *
 * Lean stops at the rooms screen while the lean rooms bug stands (LEAN_ROOMS_BUG in the fault suite's hotel-flow.ts): its first
 * four screens are pinned and the file says where it stopped. When the bug is fixed the run differs, and that is the cue to
 * flip the flag and rewrite with REGRESSION_UPDATE=1.
 *
 * Refreshed 2026-12-26 for two documented changes, each read in the diff: every review group has its own h2 (accessibility.md
 * §9A, SC 2.4.10; all modes), and the lean room list carries "More about <room>" with the room's facts (D-156, design-doc §28).
 */
import { expect, test } from '@playwright/test';
import { COPY } from '../fault/support/copy';
import { driveTo, h1Of, LEAN_ROOMS_BUG, MODES, openInMode, watchModel } from '../fault/support/hotel-flow';
import { projectScreen } from './support/plan';
import { matchSnapshot } from './support/snapshot';

/** While lean cannot pass the rooms screen the stall is certain: do not wait the full 30 s for it. */
const STALL = { moveTimeoutMs: LEAN_ROOMS_BUG ? 4_000 : 30_000 };

const VIEWPORTS = [{ width: 844, height: 390 }, { width: 480, height: 800 }] as const;

for (const mode of MODES) {
  for (const viewport of VIEWPORTS) {
    test(`plans ${mode} at ${viewport.width} px: every screen of the booking matches its snapshot`, async ({ page }) => {
      const model = watchModel(page);
      await page.setViewportSize(viewport);
      await openInMode(page, mode, { frozen: true });
      const blocks: string[] = [];
      const capture = async (key: string, again?: boolean): Promise<void> => {
        // The screen is committed, then its focus and status are set: sample until two reads in a row agree.
        let last = '';
        await expect.poll(async () => { const now = await projectScreen(page); const same = now === last; last = now; return same; }).toBe(true);
        blocks.push(`## ${key}${again === true ? ' (the same screen, asking again)' : ''}\n${last}`);
      };
      const reached = await driveTo(page, 'result', capture, undefined, STALL).then(() => true, (error: unknown) => {
        if (mode === 'lean' && LEAN_ROOMS_BUG) return false;
        throw error;
      });
      if (!reached) blocks.push('## STOPPED at the rooms screen: lean cannot choose a room (LEAN_ROOMS_BUG)');
      else await expect(h1Of(page)).toHaveText(/^Room booked/);
      expect(model.paths(), 'a booking asks no model').toEqual([]);
      matchSnapshot(`plans-${mode}-${viewport.width}.txt`, `${blocks.join('\n\n')}\n\nreference: ${reached ? await page.getByText(COPY.reference).first().textContent() : 'none'}`);
    });
  }
}
