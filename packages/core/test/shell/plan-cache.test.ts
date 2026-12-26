// T-499: the shell solves a screen once per look. The second time the same step is built under the same look (here: the same mode set again) its plans come from the
// plan cache, marked `cache`; a different look is solved afresh. Memory only (D-62): the cache is made by `prepareSite` and emptied by the boot's stop().
import { describe, expect, it } from 'vitest';
import { makeSite } from './fake-site';

describe('the plan cache in Site mode', () => {
  it('draws the same step again from the cache, and solves it afresh under another mode', async () => {
    const t = await makeSite({ mode: 'large-simple' });
    expect(t.surface.last.plan.source).not.toBe('cache'); // the first visit is solved
    await t.site.setMode('large-simple');
    expect(t.surface.last.plan.source).toBe('cache'); // the same look: not solved again
    await t.site.setMode('lean');
    expect(t.surface.last.plan.source).not.toBe('cache'); // another look is another entry
    expect(t.failures).toEqual([]);
    expect(t.engine.streamCalls).toEqual([]); // a tap path never reaches a model (R2)
  });
});
