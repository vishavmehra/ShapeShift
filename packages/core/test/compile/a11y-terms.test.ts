// T-240 (b6b): the claims of docs/glossary.md §9 "Accessibility terms" that code can prove, on the real hotel, no browser.
//   Live region      "One per region": a rendered screen holds exactly one live region, the shell's ss-status; no other element in the tree is a
//                    live region (no role status, alert or log, no aria-live). The hold warning's alert is the shell's, drawn outside the plan.
//   Focus order      "= reading order": no element in a rendered screen takes a positive tabindex, so the order of the tree is the order of focus.
//   Focus to h1      each page has one level-1 heading (test/compile/section-headings.test.ts); focus lands on it (tests/e2e/focus.spec.ts).
//   Modes            lean, large-simple, one-step: one preset each; the plain-words copy is on in the two simple modes only.
// Not proved here: ss-why (glossary §1 "Why this screen") is built (catalog/ss-why.ts, layout/why.ts) but no screen mounts it yet: T-212.
import { describe, expect, it } from 'vitest';
import { renderPlan } from '../../src/compile/render';
import type { Tree } from '../../src/compile/render';
import { MODE_PLAIN, MODE_PRESET } from '../../src/shell/modes';
import type { ScreenPlan } from '../../src/types';
import { MODES, plansOf, reviewEnv, screenSteps } from './hotel-pages';

const all = (t: Tree): Tree[] => [t, ...(t.children ?? []).flatMap(all)];
const statusNodes = (p: ScreenPlan): number => p.nodes.filter((n) => n.c === 'ss-status').length;
const isLive = (t: Tree): boolean => /^(status|alert|log)$/.test(t.attrs['role'] ?? '') || t.attrs['aria-live'] !== undefined;

describe('glossary §9: live region, focus order', () => {
  for (const mode of MODES) {
    it(`${mode}: every page of the review has exactly one live region, and nothing else is one; no positive tabindex`, () => {
      for (const plan of plansOf('review', mode)) {
        const r = renderPlan(plan, reviewEnv(mode));
        if (!r.ok) throw new Error(r.errors.map((e) => e.detail).join('; '));
        const tree = all(r.value);
        expect(tree.filter((t) => t.tag === 'ss-status'), 'the shell\'s one status line').toHaveLength(1);
        expect(tree.filter(isLive).map((t) => t.tag), 'no live region of the plan\'s own').toEqual([]);
        expect(tree.filter((t) => Number(t.attrs['tabindex'] ?? 0) > 0).map((t) => t.tag), 'no positive tabindex').toEqual([]);
      }
    });

    it(`${mode}: no plan of any screen step asks for a second status line`, () => {
      for (const s of screenSteps) for (const plan of plansOf(s.id, mode)) expect(statusNodes(plan), s.id).toBeLessThanOrEqual(1);
    });
  }

  it('negative control: a plan page that asks for two status lines is counted, so the check above could fail', () => {
    const page = plansOf('guests', 'lean')[0];
    if (page === undefined) throw new Error('no page');
    const twice = { ...page, nodes: [...page.nodes, { c: 'ss-status' as const }, { c: 'ss-status' as const }] };
    expect(statusNodes(twice)).toBe(2);
    expect(statusNodes(page)).toBeLessThanOrEqual(1);
  });
});

describe('glossary §9: modes', () => {
  it('three modes, one preset each, and the plain-words copy only in the two simple ones', () => {
    expect(Object.keys(MODE_PRESET).sort()).toEqual(['large-simple', 'lean', 'one-step']);
    expect(new Set(Object.values(MODE_PRESET)).size).toBe(3);
    expect(MODE_PLAIN).toEqual({ lean: false, 'large-simple': true, 'one-step': true });
  });
});
