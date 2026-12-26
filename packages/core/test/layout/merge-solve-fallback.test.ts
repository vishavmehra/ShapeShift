// The guard in solveRun: a merged screen the solver would cut into parts is not a merged screen. Lean never does
// this today (no chunk limit, so no cut; see merge-solve.test.ts), so the solver is made to do it here.
import { describe, expect, it, vi } from 'vitest';
import type { SolveInput, SolveResult } from '../../src/layout/spec';

const LIMIT = vi.hoisted(() => ({ fields: 99 }));
vi.mock('../../src/layout/solver', async (original) => {
  const real = await original<typeof import('../../src/layout/solver')>();
  return {
    ...real,
    // A form with more fields than LIMIT.fields comes back in two parts.
    solve: (input: SolveInput): SolveResult => {
      const r = real.solve(input);
      const n = input.step.kind === undefined || input.step.kind === 'form' ? input.step.fields.length : 0;
      return r.ok && n > LIMIT.fields ? { ok: true, value: { ...r.value, plans: [...r.value.plans, ...r.value.plans] } } : r;
    },
  };
});

const { solveRun } = await import('../../src/layout/merge-solve');
const { FULL_CATALOG, derivedFor, field, key } = await import('./fixtures');

const step = (i: number) => ({
  step: `s${i}`,
  title: key(`t${i}`),
  fields: [{ ...field(0, 'text'), name: `f${i}`, label: key(`l${i}`) }],
  submit: { label: key(`s${i}`), action: '$flow.continue' as const },
  advance: { label: key('n'), action: '$flow.next' as const },
});
const run = (n: number) => {
  const [first, ...rest] = Array.from({ length: n }, (_, i) => step(i));
  if (first === undefined) throw new Error('no steps');
  const r = solveRun(first, { rest, title: key('run') }, { derived: derivedFor('keyboard-fast', 200), catalog: FULL_CATALOG, viewportHeightPx: 800 });
  if (!r.ok) throw new Error(r.reason);
  return r;
};

describe('solveRun guard', () => {
  it('a merged form the solver would split is tried one step shorter, down to the first step alone', () => {
    LIMIT.fields = 99;
    expect(run(4).count).toBe(4);
    LIMIT.fields = 3;
    expect(run(4).count).toBe(3);
    LIMIT.fields = 2;
    expect(run(4).count).toBe(2);
    LIMIT.fields = 1;
    const alone = run(4);
    expect(alone.count).toBe(1);
    expect(alone.value.plans).toHaveLength(1);
    expect(alone.value.plans[0]?.step).toBe('s0');
  });

  it('whatever the count, a screen of more than one step is one page', () => {
    for (const limit of [1, 2, 3, 99]) {
      LIMIT.fields = limit;
      const r = run(4);
      if (r.count > 1) expect(r.value.plans).toHaveLength(1);
    }
  });
});
