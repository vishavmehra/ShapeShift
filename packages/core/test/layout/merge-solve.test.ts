// D-156: a run of collect steps is one screen only while it stays one page. One-step is byte-for-byte what it was
// (`solveRun` is `solve` of the first step there); large-simple keeps what one page of three fields holds.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { solveRun } from '../../src/layout/merge-solve';
import { solve } from '../../src/layout/solver';
import type { FieldSpec, StepSpec } from '../../src/layout/spec';
import { PRESET_IDS } from '../../src/types';
import { FULL_CATALOG, derivedFor, field, key, viewportArb } from './fixtures';

const TITLE = key('step.dates.title.run');
const step = (id: string, f: FieldSpec): StepSpec => ({
  step: id,
  title: key(`step.${id}.title`),
  fields: [f],
  submit: { label: key(`submit.${id}`), action: '$flow.continue' },
  advance: { label: key('action.next.label'), action: '$flow.next' },
});
const named = (name: string, kind: FieldSpec['kind']): FieldSpec => ({ ...field(0, kind), name, label: key(`label.${name}`) });
const hotel = (): StepSpec[] => [step('dates', named('checkIn', 'date')), step('nights', named('nights', 'number')), step('guests', named('guests', 'number'))];
const run = (preset: (typeof PRESET_IDS)[number], vp: number, specs = hotel(), b = 200) => {
  const [first, ...rest] = specs;
  if (first === undefined) throw new Error('no specs');
  const r = solveRun(first, { rest, title: TITLE }, { derived: derivedFor(preset, b), catalog: FULL_CATALOG, viewportHeightPx: vp });
  if (!r.ok) throw new Error(`solveRun failed: ${r.reason}`);
  return r;
};
const fieldsOf = (r: ReturnType<typeof run>) => r.value.plans.flatMap((p) => p.nodes.flatMap((n) => (n.bind?.field === undefined ? [] : [n.bind.field])));

describe('solveRun', () => {
  it('lean on a normal window: three steps, one page, every field once in order', () => {
    const r = run('keyboard-fast', 800);
    expect(r.count).toBe(3);
    expect(r.value.plans).toHaveLength(1);
    expect(fieldsOf(r)).toEqual(['checkIn', 'nights', 'guests']);
  });

  it('lean never cuts a merged screen into parts, on any window: no limit, so one page (the guard in solveRun stays idle)', () => {
    fc.assert(
      fc.property(fc.integer({ min: 20, max: 2400 }), (vp) => {
        const r = run('keyboard-fast', vp);
        expect(r.count).toBe(3);
        expect(r.value.plans).toHaveLength(1);
      }),
      { numRuns: 200 },
    );
  });

  it('one-step: the first step alone, the very plans `solve` gives (D-156 "must not change")', () => {
    fc.assert(
      fc.property(fc.constantFrom(...PRESET_IDS.filter((p) => derivedFor(p, 200).ability.chunkLimit === 1)), viewportArb, fc.double({ min: 0, max: 1500, noNaN: true }), (preset, vp, b) => {
        const r = run(preset, vp, hotel(), b);
        const direct = solve({ step: hotel()[0] as StepSpec, derived: derivedFor(preset, b), catalog: FULL_CATALOG, viewportHeightPx: vp });
        expect(r.count).toBe(1);
        expect(direct.ok && r.value).toEqual(direct.ok ? direct.value : undefined);
      }),
      { numRuns: 300 },
    );
  });

  it('large-simple: what is merged is one page of at most three fields (PR-04); what is not is the first step alone', () => {
    const FEW = PRESET_IDS.filter((p) => derivedFor(p, 200).ability.chunkLimit === 3);
    fc.assert(
      fc.property(fc.constantFrom(...FEW), viewportArb, fc.double({ min: 0, max: 1500, noNaN: true }), fc.integer({ min: 2, max: 5 }), (preset, vp, b, n) => {
        const specs = Array.from({ length: n }, (_, i) => step(`s${i}`, named(`f${i}`, 'number')));
        const r = run(preset, vp, specs, b);
        expect(r.count).toBeGreaterThanOrEqual(1);
        expect(r.count).toBeLessThanOrEqual(3);
        if (r.count > 1) {
          expect(r.value.plans).toHaveLength(1);
          const asked = r.value.plans[0]?.nodes.filter((nd) => nd.bind?.field !== undefined).length ?? 0;
          expect(asked).toBe(r.count);
        } else {
          const direct = solve({ step: specs[0] as StepSpec, derived: derivedFor(preset, b), catalog: FULL_CATALOG, viewportHeightPx: vp });
          expect(direct.ok && r.value).toEqual(direct.ok ? direct.value : undefined);
        }
      }),
      { numRuns: 200 },
    );
  });

  it('a run that cannot merge (a choice second) is the first step alone', () => {
    const [a] = hotel();
    const r = run('keyboard-fast', 800, [a as StepSpec, step('choose_room', field(3, 'choice', 3))]);
    expect(r.count).toBe(1);
    expect(r.value.plans[0]?.step).toBe('dates');
  });

  it('deterministic: the same run twice gives the same count and plans', () => {
    fc.assert(
      fc.property(fc.constantFrom(...PRESET_IDS), viewportArb, (preset, vp) => {
        expect(run(preset, vp)).toEqual(run(preset, vp));
      }),
      { numRuns: 100 },
    );
  });

  it('reports a solver failure of the first step as it is (no catalog heading)', () => {
    const [first] = hotel();
    const r = solveRun(first as StepSpec, undefined, { derived: derivedFor('keyboard-fast', 200), catalog: { version: '0.4.0', components: new Set(['ss-button']) }, viewportHeightPx: 800 });
    expect(r).toMatchObject({ ok: false, reason: 'no-component' });
  });
});
