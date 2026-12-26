// buildStepContext (prompts §9F, models §10C): ids and names only, never the vault, the profile or what the visitor typed.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CONCIERGE_CONTEXT_OPTIONS_MAX, MODEL_TEXT_MAX_CHARS, PEER_NAME_MAX_CHARS } from '../../src/config/thresholds';
import { createCopyText } from '../../src/ports/dialog-presenters';
import { buildStepContext } from '../../src/ports/turn-context';
import { buildCopyTable } from '../../src/text/tables';
import type { CopyKey, CopyTableFile } from '../../src/types';
import type { ScreenNode, ScreenPlan } from '../../src/types/screen-plan';
import { glossary } from '../concierge/fixtures';

const FILE = {
  'step.choose.title': { text: 'Choose your room' },
  'step.review.title': { text: 'Check your booking details' },
  'step.welcome.title': { text: 'Welcome, ⟦P1⟧', params: ['name'] },
  'step.long.title': { text: `${'Very long title '.repeat(40)}end` },
  'step.multi.title': { text: 'Choose\nyour\u202e room' },
  'opt.garden': { text: 'Garden room' },
  'opt.harbour': { text: 'Harbour suite' },
} as unknown as CopyTableFile;
const built = buildCopyTable(FILE);
if (!built.ok) throw new Error(built.errors.map((e) => e.detail).join('; '));
const copy = createCopyText(built.table, glossary, 'en-IN');

const key = (k: string): CopyKey => k as CopyKey;
const plan = (nodes: readonly Partial<ScreenNode>[]): ScreenPlan =>
  ({ v: 2, catalog: '0.2.0', step: 'choose-room', class: 'c1', nodes, moreDetails: [], source: 'shipped' }) as unknown as ScreenPlan;
const choose = plan([
  { c: 'ss-heading' },
  { c: 'ss-choice-list', options: [{ value: 'g', label: key('opt.garden') }, { value: 'h', label: key('opt.harbour') }] },
]);
const review = plan([{ c: 'ss-heading' }, { c: 'ss-review' }]);
const step = (id: string, title?: string) => ({ id, ...(title === undefined ? {} : { title_key: key(title) }) });

describe('buildStepContext', () => {
  it('gives the three prompt variables from copy and the flow graph', () => {
    expect(buildStepContext(step('choose-room', 'step.choose.title'), choose, copy, { suggestable: ['review', 'choose-room'] })).toEqual({
      allowedSteps: ['review', 'choose-room'],
      stepTitle: 'Choose your room',
      visibleOptions: ['Garden room', 'Harbour suite'],
    });
  });

  it('adds the names the screen reads from data, once, after the fixed ones', () => {
    const ctx = buildStepContext(step('choose-room', 'step.choose.title'), choose, copy, {
      suggestable: [],
      dataOptions: ['Harbour suite', 'Courtyard room', 'Courtyard room'],
    });
    expect(ctx.visibleOptions).toEqual(['Garden room', 'Harbour suite', 'Courtyard room']);
  });

  it('lists no options on a screen with no choice component, whatever the caller passes', () => {
    const ctx = buildStepContext(step('review', 'step.review.title'), review, copy, {
      suggestable: [],
      dataOptions: ['Asha Verma', 'asha@example.org'],
    });
    expect(ctx.visibleOptions).toEqual([]);
    expect(JSON.stringify(ctx)).not.toMatch(/Asha|example\.org/u);
  });

  it('keeps ids only: anything that could carry a comma, a line or a sentence is dropped', () => {
    const ctx = buildStepContext(step('s'), choose, copy, { suggestable: ['review', 'a, b', 'x\ny', 'ok sentence here', '', 'pay-deposit'] });
    expect(ctx.allowedSteps).toEqual(['review', 'pay-deposit']);
  });

  it('a title that needs a value it was not given falls back to the step id, so no value gets in', () => {
    const ctx = buildStepContext(step('welcome', 'step.welcome.title'), review, copy, { suggestable: [] });
    expect(ctx.stepTitle).toBe('welcome');
    expect(buildStepContext(step('plain'), review, copy, { suggestable: [] }).stepTitle).toBe('plain'); // no title key
    expect(buildStepContext(step('x', 'step.missing.title'), review, copy, { suggestable: [] }).stepTitle).toBe('x');
  });

  it('the title is one line: control and format characters gone, capped', () => {
    expect(buildStepContext(step('m', 'step.multi.title'), review, copy, { suggestable: [] }).stepTitle).toBe('Choose your room');
    const long = buildStepContext(step('l', 'step.long.title'), review, copy, { suggestable: [] }).stepTitle;
    expect([...long].length).toBe(MODEL_TEXT_MAX_CHARS);
  });

  it(`names the first ${CONCIERGE_CONTEXT_OPTIONS_MAX} options at most, each capped and free of urls and control characters`, () => {
    const many = Array.from({ length: 30 }, (_, i) => `Room ${i}`);
    const ctx = buildStepContext(step('c'), choose, copy, { suggestable: [], dataOptions: many });
    expect(ctx.visibleOptions).toHaveLength(CONCIERGE_CONTEXT_OPTIONS_MAX);
    const odd = buildStepContext(step('c'), choose, copy, {
      suggestable: [],
      dataOptions: ['See https://evil.example/x?token=1 now', `${'N'.repeat(200)}`, '\u0000\u200b'],
    });
    expect(odd.visibleOptions.some((o) => o.includes('token'))).toBe(false);
    expect(odd.visibleOptions.every((o) => [...o].length <= PEER_NAME_MAX_CHARS)).toBe(true);
    expect(odd.visibleOptions.every((o) => !/[\p{Cc}\p{Cf}]/u.test(o))).toBe(true);
  });

  it('has no parameter for a vault, a profile or a preset, so none can be passed', () => {
    const src = buildStepContext.toString();
    expect(src).not.toMatch(/vault|profile|preset|ability/iu);
    expect(buildStepContext.length).toBe(4); // step, plan, copy, extra
  });
});

describe('PR-03-like: a context holds nothing from the vault', () => {
  const secret = fc.string({ minLength: 6, maxLength: 24, unit: 'grapheme-ascii' }).filter((s) => s.trim().length >= 6 && !/[\s,]/u.test(s));

  it('whatever the visitor typed, a screen without a choice component yields none of it', () => {
    fc.assert(
      fc.property(fc.array(secret, { minLength: 1, maxLength: 5 }), (vault) => {
        // A careless caller offers the vault values as "options": a screen with no choice component ignores them.
        const ctx = buildStepContext(step('review', 'step.review.title'), review, copy, { suggestable: ['review'], dataOptions: vault });
        const text = JSON.stringify(ctx);
        for (const value of vault) expect(text).not.toContain(value);
      }),
      { numRuns: 200 },
    );
  });

  it('a title with a placeholder never takes a vault value, however the key is chosen', () => {
    fc.assert(
      fc.property(secret, (name) => {
        const ctx = buildStepContext(step('welcome', 'step.welcome.title'), review, copy, { suggestable: [] });
        expect(JSON.stringify(ctx)).not.toContain(name);
      }),
      { numRuns: 100 },
    );
  });

  it('every output string comes from an input: ids from the graph, a title from copy, names from copy or the data list', () => {
    fc.assert(
      fc.property(
        fc.array(fc.stringMatching(/^[a-z][a-z0-9-]{0,12}$/u), { maxLength: 6 }),
        fc.array(fc.stringMatching(/^[A-Za-z][A-Za-z ]{0,30}$/u), { maxLength: 14 }),
        (ids, data) => {
          const ctx = buildStepContext(step('choose-room', 'step.choose.title'), choose, copy, { suggestable: ids, dataOptions: data });
          expect(ctx.allowedSteps.every((id) => ids.includes(id))).toBe(true);
          expect(ctx.stepTitle).toBe('Choose your room');
          expect(ctx.visibleOptions.length).toBeLessThanOrEqual(CONCIERGE_CONTEXT_OPTIONS_MAX);
          const allowed = new Set(['Garden room', 'Harbour suite', ...data.map((d) => d.replace(/\s+/gu, ' ').trim())]);
          for (const name of ctx.visibleOptions) expect(allowed.has(name)).toBe(true);
          expect(new Set(ctx.visibleOptions).size).toBe(ctx.visibleOptions.length); // each name once
        },
      ),
      { numRuns: 200 },
    );
  });
});
