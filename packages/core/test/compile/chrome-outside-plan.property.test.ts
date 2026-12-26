// Independent check (B13, verifier): the chrome the shell draws around a plan (Step n of m, Undo, the Help footer) is
// outside the plan and its hash, so it must never change what the plan itself draws, and never add what the compiler
// keeps single: one h1, one ss-status (the one live region), no tag outside the three chrome elements and ss-trust.
// Positive properties (any chrome, any plan) and negative ones (a chrome that leaks into the plan is caught).
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { renderPlan } from '../../src/compile/render';
import type { RenderEnv, Tree } from '../../src/compile/render';
import type { Chrome } from '../../src/compile/render/chrome';
import { planHash } from '../../src/compile/plan-hash';
import { createDataStore } from '../../src/data/store';
import { buildCopyTable } from '../../src/text/tables';
import type { CopyTableFile, ScreenNode } from '../../src/types';
import { glossary } from '../text/glossary';
import { node, planOf } from './fixtures';

const file = {
  meta: { locale: 'en-IN', version: 1 },
  'review.title': { text: 'Check your booking', noModel: true },
  'review.line': { text: 'Room', noModel: true },
  'body.text': { text: 'Some words.', noModel: true },
  'action.undo.label': { text: 'Undo', boundTo: 'release_hold', noModel: true },
  'action.other.label': { text: 'Other', boundTo: 'other' },
  'screen.part': { text: 'Part ⟦N1⟧ of ⟦N2⟧', params: ['page', 'count'] },
  'screen.progress': { text: 'Step ⟦N1⟧ of ⟦N2⟧', params: ['n', 'm'] },
  'help.label': { text: 'Help' },
  'help.text': { text: 'Not sure? Ask someone you trust.' },
  'trust.button': { text: 'Ask someone I trust' },
  'trust.intro': { text: 'I would like your help with this:' },
  'trust.copy': { text: 'Copy' },
  'trust.area': { text: 'Summary' },
  'trust.copied': { text: 'Copied.' },
  'peer.join.field': { text: ': ' },
  'value.yes': { text: 'Yes' },
  'value.no': { text: 'No' },
  'value.none': { text: 'Not stated' },
} as unknown as CopyTableFile;
const built = buildCopyTable(file);
if (!built.ok) throw new Error('fixture table must build');

const env = (chrome?: Chrome): RenderEnv => ({
  copy: built.ok ? built.table : (undefined as never),
  glossary,
  locale: 'en-IN',
  data: createDataStore(),
  currencyOf: () => undefined,
  vault: { reveal: () => undefined },
  ...(chrome === undefined ? {} : { chrome }),
});

const CHROME_TAGS = new Set(['ss-progress', 'ss-undo', 'ss-help', 'ss-trust']);
const all = (t: Tree): Tree[] => [t, ...(t.children ?? []).flatMap(all)];
/** The tree with every chrome element taken out, as the plan alone would be drawn. */
const withoutChrome = (t: Tree): Tree =>
  t.children === undefined ? t : { ...t, children: t.children.filter((c) => !CHROME_TAGS.has(c.tag)).map(withoutChrome) };

const h1 = node({ c: 'ss-heading', level: 1, text: 'review.title' });
const body = node({ c: 'ss-text-block', text: 'body.text' });
const status = node({ c: 'ss-status' });
const arbPlan = fc
  .record({ body: fc.integer({ min: 0, max: 4 }), withStatus: fc.boolean(), part: fc.boolean() })
  .map(({ body: n, withStatus, part }) => {
    const nodes: ScreenNode[] = [h1, ...Array.from({ length: n }, () => body), ...(withStatus ? [status] : [])];
    return planOf(nodes, part ? { page: { index: 0, count: 2 } } : {});
  });
const arbChrome = fc.record(
  {
    progress: fc.record({ n: fc.integer({ min: 1, max: 9 }), m: fc.integer({ min: 1, max: 20 }) }),
    help: fc.boolean(),
    undo: fc.constant({ label: 'action.undo.label' as never, action: 'release_hold' }),
  },
  { requiredKeys: [] },
);

const draw = (plan: ReturnType<typeof planOf>, chrome?: Chrome): Tree => {
  const r = renderPlan(plan, env(chrome));
  if (!r.ok) throw new Error(r.errors.map((e) => e.detail).join('; '));
  return r.value;
};

describe('chrome stays outside the plan (positive)', () => {
  it('taking the chrome out leaves exactly the tree the plan draws alone', () => {
    fc.assert(
      fc.property(arbPlan, arbChrome, (plan, chrome) => {
        expect(withoutChrome(draw(plan, chrome))).toEqual(draw(plan));
      }),
      { numRuns: 300 },
    );
  });

  it('the plan and its hash are the same whatever chrome is drawn around it', async () => {
    await fc.assert(
      fc.asyncProperty(arbPlan, arbChrome, async (plan, chrome) => {
        const before = JSON.stringify(plan);
        const hash = await planHash(plan);
        draw(plan, chrome);
        expect(JSON.stringify(plan)).toBe(before);
        expect(await planHash(plan)).toBe(hash);
      }),
      { numRuns: 100 },
    );
  });

  it('chrome adds no second h1, no second ss-status, and no tag but its own', () => {
    fc.assert(
      fc.property(arbPlan, arbChrome, (plan, chrome) => {
        const plain = all(draw(plan));
        const dressed = all(draw(plan, chrome));
        const count = (tree: Tree[], tag: string, pick?: (t: Tree) => boolean) => tree.filter((t) => t.tag === tag && (pick?.(t) ?? true)).length;
        expect(count(dressed, 'ss-status')).toBe(1);
        expect(count(dressed, 'ss-status')).toBe(count(plain, 'ss-status'));
        expect(count(dressed, 'ss-heading', (t) => t.attrs['level'] === '1')).toBe(count(plain, 'ss-heading', (t) => t.attrs['level'] === '1'));
        const added = dressed.map((t) => t.tag).filter((tag) => !plain.map((p) => p.tag).includes(tag));
        expect(added.filter((tag) => !CHROME_TAGS.has(tag))).toEqual([]);
      }),
      { numRuns: 300 },
    );
  });

  it('what chrome asks for is what is drawn: progress after the h1, help last, undo before help', () => {
    fc.assert(
      fc.property(arbPlan, arbChrome, (plan, chrome) => {
        const kids = (draw(plan, chrome).children ?? []).map((c) => c.tag);
        expect(kids.includes('ss-progress')).toBe(chrome.progress !== undefined);
        expect(kids.includes('ss-undo')).toBe(chrome.undo !== undefined);
        expect(kids.includes('ss-help')).toBe(chrome.help === true);
        if (chrome.progress !== undefined) expect(kids.indexOf('ss-progress')).toBeGreaterThan(kids.indexOf('ss-heading'));
        if (chrome.help === true) expect(kids.at(-1)).toBe('ss-help');
        if (chrome.undo !== undefined && chrome.help === true) expect(kids.indexOf('ss-undo')).toBeLessThan(kids.indexOf('ss-help'));
      }),
      { numRuns: 300 },
    );
  });
});

describe('chrome is never trusted to name a control it does not own (negative)', () => {
  it('an Undo whose label belongs to another action draws nothing at all, for any plan (I7 for chrome)', () => {
    fc.assert(
      fc.property(arbPlan, (plan) => {
        const r = renderPlan(plan, env({ undo: { label: 'action.other.label' as never, action: 'release_hold' } }));
        expect(r.ok).toBe(false);
      }),
      { numRuns: 60 },
    );
  });

  it('the checker would notice chrome that leaked into the plan: a tree with an extra chrome element differs from the plain one', () => {
    // Guard on the first property: if "without chrome" ever ignored the chrome tags it would pass for the wrong reason.
    const dressed = draw(planOf([h1, body]), { progress: { n: 1, m: 2 }, help: true });
    expect(all(dressed).some((t) => CHROME_TAGS.has(t.tag))).toBe(true);
    expect(dressed).not.toEqual(draw(planOf([h1, body])));
  });
});
