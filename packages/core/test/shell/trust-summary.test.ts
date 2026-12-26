// b6b R1 (T-206, T-216): "Ask someone I trust" shares one summary of the whole step, so a screen of a step with more than one page is drawn with every page
// of the step in `io.chrome.summary` (the page on show among them); a one-page step carries none, and the teach-back question never does.
import { describe, expect, it } from 'vitest';
import { makeSite, toReview } from './fake-site';

describe('the pages of a split step reach the chrome', () => {
  it('one-step review: every screen drawn carries all pages of its step, or none when the step is one page', async () => {
    const t = await makeSite({ mode: 'one-step' });
    await toReview(t);
    const drawn = t.surface.shown;
    expect(drawn.length).toBeGreaterThan(3);
    for (const { plan, io } of drawn) {
      const summary = io.chrome?.summary;
      if (summary !== undefined) {
        expect(summary.length, `${plan.step}: a summary of one page is the page itself`).toBeGreaterThan(1);
        expect(summary, `${plan.step}: the page on show is one of them`).toContain(plan);
        expect(new Set(summary.map((p) => p.step)), 'all pages are of this step').toEqual(new Set([plan.step]));
      }
    }
    expect(drawn.some((d) => d.io.chrome?.summary !== undefined), 'at least one step of this run is split').toBe(true);
    const last = drawn.at(-1);
    expect(last?.plan.step).toBe('review');
    t.site.stop();
  });
});
