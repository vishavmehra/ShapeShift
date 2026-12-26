// F-03 (flow.md section 8): a live audit violation falls back down the ladder (chosen, next elite, lean list) and ends
// at the original page. Positive and negative cases, and a property: whatever is shown is the first plan in order that
// the audit passed, and a plan the audit refused is never shown.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { showFirstAudited } from '../../src/audit/fallback';
import type { Attempt, Rung } from '../../src/audit/fallback';

const at = (rung: Rung, plan: string | undefined, log: string[] = []): Attempt<string> => ({
  rung,
  build: () => {
    log.push(`build ${rung}`);
    return plan;
  },
});
const passes = (...ok: string[]) => async (plan: string): Promise<boolean> => ok.includes(plan);

describe('showFirstAudited', () => {
  it('shows the chosen plan when it passes, and builds nothing after it', async () => {
    const log: string[] = [];
    const r = await showFirstAudited([at('chosen', 'A', log), at('elite', 'B', log), at('lean', 'C', log)], passes('A', 'B', 'C'));
    expect(r).toEqual({ shown: true, rung: 'chosen', plan: 'A', tried: ['chosen'] });
    expect(log).toEqual(['build chosen']);
  });

  it('on a violation tries the next elite, then the lean list, in that order', async () => {
    const r = await showFirstAudited([at('chosen', 'A'), at('elite', 'B'), at('lean', 'C')], passes('C'));
    expect(r).toEqual({ shown: true, rung: 'lean', plan: 'C', tried: ['chosen', 'elite', 'lean'] });
  });

  it('skips a rung that has no plan to offer (no elite variants yet): it is not counted as tried', async () => {
    const r = await showFirstAudited([at('chosen', 'A'), at('elite', undefined), at('lean', 'C')], passes('C'));
    expect(r).toEqual({ shown: true, rung: 'lean', plan: 'C', tried: ['chosen', 'lean'] });
  });

  it('shows nothing when no plan passes: the caller shows the original page (negative)', async () => {
    const r = await showFirstAudited([at('chosen', 'A'), at('elite', 'B'), at('lean', 'C')], passes());
    expect(r).toEqual({ shown: false, tried: ['chosen', 'elite', 'lean'] });
  });

  it('shows nothing when there is nothing to try', async () => {
    expect(await showFirstAudited<string>([], passes('A'))).toEqual({ shown: false, tried: [] });
    expect(await showFirstAudited([at('elite', undefined)], passes('A'))).toEqual({ shown: false, tried: [] });
  });

  it('an audit that throws is not a pass: the next rung is tried and the unfinished plan is not shown', async () => {
    const audit = async (plan: string): Promise<boolean> => {
      if (plan === 'A') throw new Error('frame timed out');
      return plan === 'C';
    };
    expect(await showFirstAudited([at('chosen', 'A'), at('lean', 'C')], audit)).toEqual({ shown: true, rung: 'lean', plan: 'C', tried: ['chosen', 'lean'] });
    const never = async (): Promise<boolean> => {
      throw new Error('frame timed out');
    };
    expect(await showFirstAudited([at('chosen', 'A'), at('lean', 'C')], never)).toEqual({ shown: false, tried: ['chosen', 'lean'] });
  });

  it('a rung that cannot be built (it throws) is skipped, not shown and not fatal', async () => {
    const broken: Attempt<string> = { rung: 'elite', build: () => { throw new Error('no variant'); } };
    expect(await showFirstAudited([at('chosen', 'A'), broken, at('lean', 'C')], passes('C'))).toEqual({ shown: true, rung: 'lean', plan: 'C', tried: ['chosen', 'lean'] });
  });

  it('does not audit the same plan twice when the lean list is the plan that just failed (keyOf)', async () => {
    const seen: string[] = [];
    const audit = async (plan: string): Promise<boolean> => (seen.push(plan), false);
    const r = await showFirstAudited([at('chosen', 'A'), at('lean', 'A')], audit, (p) => p);
    expect(seen).toEqual(['A']);
    expect(r).toEqual({ shown: false, tried: ['chosen'] });
  });

  it('shows the first plan in order that passes, never one the audit refused (property)', async () => {
    const arbRungs = fc.array(fc.record({ rung: fc.constantFrom<Rung>('chosen', 'elite', 'lean'), plan: fc.option(fc.integer({ min: 0, max: 5 }).map(String), { nil: undefined }), ok: fc.boolean() }), { maxLength: 6 });
    await fc.assert(
      fc.asyncProperty(arbRungs, async (rungs) => {
        // The audit answers by plan name; the same name always gets the same answer.
        const verdict = new Map<string, boolean>();
        for (const r of rungs) if (r.plan !== undefined && !verdict.has(r.plan)) verdict.set(r.plan, r.ok);
        const audited: string[] = [];
        const result = await showFirstAudited(
          rungs.map((r) => at(r.rung, r.plan)),
          async (plan) => (audited.push(plan), verdict.get(plan) === true),
        );
        const firstPass = rungs.find((r) => r.plan !== undefined && verdict.get(r.plan) === true);
        if (firstPass === undefined) expect(result.shown).toBe(false);
        else expect(result).toMatchObject({ shown: true, plan: firstPass.plan, rung: firstPass.rung });
        if (result.shown) expect(verdict.get(result.plan)).toBe(true);
        expect(result.tried.length).toBe(audited.length);
      }),
      { numRuns: 200 },
    );
  });
});
