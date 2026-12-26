import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { planHash } from '../../src/compile/plan-hash';
import { node, planOf } from './fixtures';

const base = planOf([node({ c: 'ss-heading', level: 1, text: 'step.room.title' })]);

describe('planHash', () => {
  it('is 64 lower-case hex characters', async () => {
    expect(await planHash(base)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('ignores `source`, so shipped, cached and live copies of a layout hash alike', async () => {
    for (const source of ['shipped', 'cache', 'live'] as const) {
      expect(await planHash({ ...base, source })).toBe(await planHash(base));
    }
  });

  it('ignores key order (JCS)', async () => {
    const shuffled = JSON.parse(
      JSON.stringify({ nodes: base.nodes, source: 'x', class: base.class, v: 2, step: base.step, moreDetails: [], catalog: '0.4.0' }),
    );
    expect(await planHash(shuffled)).toBe(await planHash(base));
  });

  it('changes when any meaningful field changes (property)', async () => {
    const h = await planHash(base);
    await fc.assert(
      fc.asyncProperty(fc.constantFrom('step', 'class', 'catalog'), fc.string({ minLength: 1 }), async (field, value) => {
        fc.pre(value !== (base as unknown as Record<string, string>)[field]);
        return (await planHash({ ...base, [field]: value })) !== h;
      }),
      { numRuns: 50 },
    );
  }, 20_000);
});
