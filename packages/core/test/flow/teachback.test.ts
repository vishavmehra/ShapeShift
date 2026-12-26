// One-step teach-back (flow.md S-12, S-12c): the pure state machine, its controller, and the screen it asks for.
// Property tests have a positive side (a right answer always goes on, the way on always opens) and a negative
// side (a wrong answer never goes on by itself, and the plan fails the invariants when its copy is wrong).
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { catalogAllowlist } from '../../src/compile/catalog-allowlist';
import { checkPlan } from '../../src/compile/check-plan';
import type { PlanContext } from '../../src/compile/check-plan';
import { D34_ROUTE } from '../../src/compile/invariants/commitment';
import { renderPlan } from '../../src/compile/render';
import type { RenderEnv, Tree } from '../../src/compile/render';
import { buildValidators } from '../../src/compile/validators-build';
import { TEACHBACK_MAX_TRIES, T } from '../../src/config/thresholds';
import { createDataStore } from '../../src/data/store';
import { TEACHBACK_FIELD, createTeachBack, gradeTeachBack, parseAnswer, teachBackOn } from '../../src/flow/teachback';
import type { Round, TeachBackSpec } from '../../src/flow/teachback';
import { FLOW_INTENTS } from '../../src/flow/spec-copy';
import { teachBackContext, teachBackPlan } from '../../src/flow/teachback-plan';
import { buildCopyTable } from '../../src/text/tables';
import type { ActionContract, BindingPath, ClassId, CopyKey, CopyTableFile, StepId } from '../../src/types';
import { glossary } from '../text/glossary';
import { realCatalog, schemaSet } from '../compile/schemas';

const spec: TeachBackSpec = {
  step: 'review' as StepId,
  ask: 'teachback.nights' as CopyKey,
  again: 'teachback.nights.again' as CopyKey,
  againOne: 'teachback.nights.again.one' as CopyKey,
  explain: 'teachback.nights.explain' as CopyKey,
  explainOne: 'teachback.nights.explain.one' as CopyKey,
  fact: '$data.quote_stay.nights' as BindingPath,
  min: 1,
  max: 30,
};

const file = {
  meta: { locale: 'en-IN', version: 1 },
  'teachback.nights': { text: 'How many nights are you booking?' },
  'teachback.nights.again': { text: 'Not quite. You are booking ⟦N1⟧ nights.', params: ['nights'] },
  'teachback.nights.again.one': { text: 'Not quite. You are booking ⟦N1⟧ night.', params: ['nights'] },
  'teachback.nights.explain': { text: 'You are booking ⟦N1⟧ nights. That is what you will be asked to confirm.', params: ['nights'] },
  'teachback.nights.explain.one': { text: 'You are booking ⟦N1⟧ night. That is what you will be asked to confirm.', params: ['nights'] },
  'action.continue.label': { text: 'Continue', boundTo: 'continue' },
  'value.yes': { text: 'Yes' },
  'value.no': { text: 'No' },
  'value.none': { text: 'Not stated' },
} as unknown as CopyTableFile;
const built = buildCopyTable(file);
if (!built.ok) throw new Error('fixture copy must build');
const copy = built.table;

const validators = buildValidators({ ...schemaSet, catalog: realCatalog() });
const catalog = catalogAllowlist(realCatalog());
const quote: ActionContract = {
  name: 'quote_stay', description: 'quote', effect: 'read', inputSchema: { type: 'object', properties: {} },
  outputSchema: { type: 'object', properties: { nights: { type: 'integer' } } },
};
const base: PlanContext = {
  catalog,
  bindings: { actions: new Map([['quote_stay', quote]]), intents: FLOW_INTENTS, targets: new Map() },
  commitment: { step: undefined, routeOf: D34_ROUTE },
  copy: copy.entries,
  originalFields: [],
};
const ctx = teachBackContext(spec, base);
const CLASS = 'C6' as ClassId;
const ROUNDS: readonly Round[] = ['ask', 'again', 'explain'];

describe('teachBackOn: the preset decides, the visitor can switch (U-03)', () => {
  it('follows the preset when the visitor has not chosen', () => {
    expect([teachBackOn('on'), teachBackOn('optional'), teachBackOn('off')]).toEqual([true, false, false]);
  });
  it('lets the visitor turn it off, or on where the preset offers it', () => {
    expect([teachBackOn('on', false), teachBackOn('optional', true)]).toEqual([false, true]);
  });
  it('never asks under a preset that says off, whatever the visitor chose (property)', () => {
    fc.assert(fc.property(fc.option(fc.boolean(), { nil: undefined }), (visitor) => !teachBackOn('off', visitor)));
  });
});

describe('parseAnswer and gradeTeachBack', () => {
  it('reads whole numbers and nothing else (property)', () => {
    fc.assert(fc.property(fc.integer({ min: -9999, max: 9999 }), (n) => parseAnswer(String(n)) === n && parseAnswer(n) === n));
    for (const odd of ['', ' ', '2.5', '2 nights', 'two', '1e3', undefined, null, {}, Number.NaN]) expect(parseAnswer(odd), String(odd)).toBeNull();
  });

  it('the right answer always passes, however many were wrong before (positive property)', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 20 }), fc.integer({ min: 1, max: 30 }), fc.integer({ min: 2, max: 5 }), (wrong, n, max) =>
        gradeTeachBack(wrong, n, String(n), max).kind === 'pass'),
    );
  });

  it('a wrong answer never passes, counts exactly once, and ends in the explanation at the limit (negative property)', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 20 }), fc.integer({ min: 1, max: 30 }), fc.string(), fc.integer({ min: 2, max: 5 }), (wrong, n, raw, max) => {
        fc.pre(parseAnswer(raw) !== n);
        const v = gradeTeachBack(wrong, n, raw, max);
        return v.kind !== 'pass' && v.wrong === wrong + 1 && (v.kind === 'explain') === (wrong + 1 >= max);
      }),
    );
  });

  it('uses the number in thresholds.ts, which is inside its range', () => {
    expect(TEACHBACK_MAX_TRIES).toBe(T.TEACHBACK_MAX_TRIES);
    expect(gradeTeachBack(TEACHBACK_MAX_TRIES - 1, 2, '9').kind).toBe('explain');
    expect(gradeTeachBack(TEACHBACK_MAX_TRIES - 2, 2, '9').kind).toBe('again');
  });
});

describe('the controller: it asks, re-asks, explains and never blocks (S-12c)', () => {
  function run(expected: number, max = TEACHBACK_MAX_TRIES) {
    const shown: Round[] = [];
    let proceeded = 0;
    const tb = createTeachBack(expected, { show: async (r) => void shown.push(r), proceed: async () => (proceeded += 1) > 0 }, max);
    return { tb, shown, proceeded: () => proceeded };
  }
  const tap = (answer: string) => ({ [TEACHBACK_FIELD]: answer });

  it('goes on after a right first answer, once', async () => {
    const r = run(3);
    await r.tb.start();
    expect(await r.tb.tap(tap('3'))).toBe(true);
    expect([r.shown, r.proceeded(), r.tb.round]).toEqual([['ask'], 1, null]);
    expect(await r.tb.tap(tap('3'))).toBe(false); // nothing is being asked now: a second tap does not book twice
    expect(r.proceeded()).toBe(1);
  });

  it('shows the fact again after a wrong answer, then accepts the right one', async () => {
    const r = run(3);
    await r.tb.start();
    await r.tb.tap(tap('9'));
    expect([r.shown, r.proceeded()]).toEqual([['ask', 'again'], 0]);
    await r.tb.tap(tap('3'));
    expect(r.proceeded()).toBe(1);
  });

  it('after the last wrong answer explains in plain words, and the next tap goes on (third try)', async () => {
    const r = run(3);
    await r.tb.start();
    for (let i = 0; i < TEACHBACK_MAX_TRIES; i += 1) await r.tb.tap(tap('9'));
    expect(r.shown).toEqual(['ask', ...Array<Round>(TEACHBACK_MAX_TRIES - 1).fill('again'), 'explain']);
    expect(r.proceeded()).toBe(0);
    await r.tb.tap(undefined); // nothing typed on the explanation screen
    expect([r.proceeded(), r.tb.round]).toEqual([1, null]);
  });

  it('for any run of answers: goes on at most once, never before a right answer or the explanation, and never after more than max + 1 taps (property)', async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 1, max: 30 }), fc.integer({ min: 2, max: 5 }), fc.array(fc.oneof(fc.integer({ min: 0, max: 40 }).map(String), fc.string()), { minLength: 1, maxLength: 12 }), async (expected, max, answers) => {
        const r = run(expected, max);
        await r.tb.start();
        let taps = 0;
        let wrongBefore = 0;
        for (const a of answers) {
          const before = r.proceeded();
          const was = r.tb.round;
          if (was === null) break;
          taps += 1;
          await r.tb.tap(tap(a));
          const right = parseAnswer(a) === expected;
          const opens = was === 'explain' || right;
          if (r.proceeded() !== before + (opens ? 1 : 0)) return false; // the way on opens exactly for a right answer or after the explanation
          if (!opens) wrongBefore += 1;
          if (wrongBefore > max) return false; // wrong answers are bounded
        }
        return r.proceeded() <= 1 && taps <= max + 1;
      }),
      { numRuns: 200 },
    );
  });

  it('a controller that was never started does nothing', async () => {
    const r = run(3);
    expect(await r.tb.tap(tap('3'))).toBe(false);
    expect(r.proceeded()).toBe(0);
  });
});

describe('the teach-back screen is a plan the invariants judge', () => {
  it.each(ROUNDS)('round %s passes the schema and I1 to I8, with the stepper only where an answer is wanted', (round) => {
    const plan = teachBackPlan(spec, round, 3, CLASS, '0.4.0');
    const r = checkPlan(plan, validators.plan, ctx);
    expect(r.ok, r.ok ? '' : JSON.stringify(r.errors)).toBe(true);
    expect(plan.nodes.some((n) => n.c === 'ss-stepper')).toBe(round !== 'explain');
    expect(plan.nodes.filter((n) => n.c === 'ss-heading' && n.level === 1)).toHaveLength(1);
  });

  it('picks the singular copy for one night', () => {
    const again = teachBackPlan(spec, 'again', 1, CLASS, '0.4.0');
    expect(again.nodes.find((n) => n.c === 'ss-text-block')?.text).toBe(spec.againOne);
  });

  it('fails I4 when the site names a copy key that is not in its table (negative)', () => {
    const bad = { ...spec, again: 'teachback.nights.missing' as CopyKey };
    const r = checkPlan(teachBackPlan(bad, 'again', 3, CLASS, '0.4.0'), validators.plan, teachBackContext(bad, base));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.map((e) => e.detail)).toContain('I4: node 1: copy key is not in the table');
  });

  it('fails I2 when the stepper range is wider than the stand-in argument (negative)', () => {
    const wide = { ...spec, max: 999 };
    const plan = teachBackPlan(wide, 'ask', 3, CLASS, '0.4.0');
    expect(checkPlan(plan, validators.plan, ctx).ok).toBe(false);
  });

  it('renders the fact from the data, in words, with the singular for one night', () => {
    const env = (nights: number): RenderEnv => {
      const store = createDataStore();
      store.put('quote_stay' as never, { nights });
      return { copy, glossary, locale: 'en-IN', data: store, currencyOf: () => undefined };
    };
    const texts = (t: Tree): string[] => [t.attrs['text'] ?? '', ...(t.children ?? []).flatMap(texts)];
    const draw = (round: Round, nights: number): string[] => {
      const r = renderPlan(teachBackPlan(spec, round, nights, CLASS, '0.4.0'), env(nights));
      if (!r.ok) throw new Error(r.errors.map((e) => e.detail).join('; '));
      return texts(r.value);
    };
    expect(draw('again', 3)).toContain('Not quite. You are booking 3 nights.');
    expect(draw('again', 1)).toContain('Not quite. You are booking 1 night.');
    expect(draw('explain', 2).some((s) => s.startsWith('You are booking 2 nights.'))).toBe(true);
  });
});
