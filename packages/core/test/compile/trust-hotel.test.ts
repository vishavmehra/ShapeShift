// "Ask someone I trust" on the real hotel (T-206, T-214, T-237, T-208; flow.md S-53, accessibility.md §5.20 and §5.21), no browser.
// 1. The shell asks for the Help footer on every step of the hotel flow in every mode (WCAG 3.2.6), and for "Step n of m" outside lean.
// 2. Every page of the real review, in every mode, carries one ss-trust whose summary is exactly the page's own review lines minus the
//    personal ones: the guest's name and email (the `$vault` lines) are on the screen and in no summary (R6). The summary is text built from
//    copy and bound data: the plan holds no vault value, and the summary is a property, never an attribute.
import { describe, expect, it } from 'vitest';
import { renderPlan } from '../../src/compile/render';
import type { RenderEnv, Tree } from '../../src/compile/render';
import { initialState } from '../../src/flow/state';
import { chromeFor } from '../../src/shell/chrome';
import type { ScreenPlan, StepId } from '../../src/types';
import { engineCopy } from '../flow/copy-tables';
import { CANARY, graph, MODES, plansOf, reviewEnv } from './hotel-pages';

const COUNTED = new Set(['collect', 'choose', 'info', 'review']); // compile/progress.ts: the kinds that are a screen of their own

describe('the shell asks for the Help footer on every step of the hotel flow, in every mode', () => {
  const state = initialState(graph);
  for (const mode of MODES) {
    it(`${mode}: help on every step; the step count only outside lean, only on a screen step`, () => {
      expect(graph.steps.length).toBeGreaterThanOrEqual(10);
      for (const s of graph.steps) {
        const chrome = chromeFor(graph, state, s.id as StepId, mode);
        expect({ step: s.id, help: chrome.help }).toEqual({ step: s.id, help: true });
        if (mode === 'lean' || !COUNTED.has(s.kind)) expect({ step: s.id, progress: chrome.progress }).toEqual({ step: s.id, progress: undefined });
      }
      if (mode !== 'lean') expect(chromeFor(graph, state, 'dates' as StepId, mode).progress).toMatchObject({ n: 1 });
    });
  }
});

const all = (t: Tree): Tree[] => [t, ...(t.children ?? []).flatMap(all)];
interface Line { readonly term: string; readonly value: string }
const reviewLines = (t: Tree): Line[] =>
  all(t).filter((x) => x.tag === 'ss-review').flatMap((r) => ((r.props?.['groups'] ?? []) as { lines: Line[] }[]).flatMap((g) => g.lines));

describe('the summary on each page of the real review is its own lines, without the personal ones (R6)', () => {
  for (const mode of MODES) {
    it(`${mode}: one ss-trust per page, the summary is the page's non-personal review lines, and no vault value is in it`, () => {
      const plans = plansOf('review', mode);
      expect(plans.length, 'one-step shows a group at a time, so the review is in several parts').toBeGreaterThanOrEqual(mode === 'one-step' ? 2 : 1);
      let sawGuest = false;
      let sawTotal = false;
      for (const plan of plans) {
        const r = renderPlan(plan, reviewEnv(mode));
        if (!r.ok) throw new Error(r.errors.map((e) => e.detail).join('; '));
        const trust = all(r.value).filter((x) => x.tag === 'ss-trust');
        expect(trust, 'one "Ask someone I trust" on the page').toHaveLength(1);
        expect(Object.keys(trust[0]?.attrs ?? {}), 'the summary is a property, never an attribute').not.toContain('summary');
        const summary = String(trust[0]?.props?.['summary']);
        const lines = reviewLines(r.value);
        const personal = lines.filter((l) => (Object.values(CANARY) as string[]).includes(l.value));
        sawGuest ||= personal.length > 0;
        expect(summary, 'no personal value, in any form').not.toMatch(/Canary|Quillon|8f3a/);
        const [intro, heading, ...body] = summary.split('\n');
        expect(intro, 'the plain request first, from the copy key').toBe((engineCopy as unknown as Record<string, { text: string }>)['trust.intro']?.text);
        expect(heading, 'then the page heading').toBeTruthy();
        expect(body, 'exactly the page review lines that are not personal, in order').toEqual(lines.filter((l) => !personal.includes(l)).map((l) => `${l.term}: ${l.value}`));
        sawTotal ||= body.some((l) => l.includes('9,000'));
      }
      expect(sawGuest, 'the guest lines were on a page, so the check above is not empty').toBe(true);
      expect(sawTotal, 'the total is in the summary of the page that holds it').toBe(true);
    });
  }
});

// R1 (b6b register): on a split review one share must hold the whole review, from any part, and the part with Book holds only the guest.
// The shell passes the step's pages as `chrome.summary`; the render builds the share from them. Personal lines stay out on every page (R6).
describe('with the step pages passed, the summary on every page holds the whole review, without the personal lines', () => {
  const personalValue = (v: string): boolean => (Object.values(CANARY) as string[]).includes(v);
  const textOf = (summary: unknown): string[] => String(summary).split('\n');
  const trustOf = (plan: ScreenPlan, env: RenderEnv): { summary: string; tree: Tree } => {
    const r = renderPlan(plan, env);
    if (!r.ok) throw new Error(r.errors.map((e) => e.detail).join('; '));
    const trust = all(r.value).filter((x) => x.tag === 'ss-trust');
    expect(trust, 'one "Ask someone I trust" on the page').toHaveLength(1);
    expect(Object.keys(trust[0]?.attrs ?? {}), 'the summary is a property, never an attribute').not.toContain('summary');
    return { summary: String(trust[0]?.props?.['summary']), tree: r.value };
  };

  for (const mode of MODES) {
    it(`${mode}: every page's share is the intro, its own heading, then every page's non-personal lines in order`, () => {
      const plans = plansOf('review', mode);
      const whole = plans.flatMap((p) => reviewLines(trustOf(p, reviewEnv(mode)).tree)).filter((l) => !personalValue(l.value)).map((l) => `${l.term}: ${l.value}`);
      expect(whole.some((l) => l.includes('9,000')), 'the total is somewhere in the review').toBe(true);
      for (const plan of plans) {
        const own = textOf(trustOf(plan, reviewEnv(mode)).summary);
        const { summary } = trustOf(plan, reviewEnv(mode, plans));
        const [intro, heading, ...body] = textOf(summary);
        expect(intro, 'the plain request first, as before').toBe(own[0]);
        expect(heading, "this page's heading, not another page's").toBe(own[1]);
        expect(body, 'every non-personal line of the whole review, in order, once').toEqual(whole);
        expect(summary, 'no personal value, in any form').not.toMatch(/Canary|Quillon|8f3a/);
      }
    });
  }

  it('one-step: the part with Book alone held only the request and heading before; with the pages it holds the total (negative control)', () => {
    const plans = plansOf('review', 'one-step');
    const last = plans[plans.length - 1];
    if (last === undefined) throw new Error('review has pages');
    const before = textOf(trustOf(last, reviewEnv('one-step')).summary);
    const after = textOf(trustOf(last, reviewEnv('one-step', plans)).summary);
    expect(before.some((l) => l.includes('9,000')), 'without the pages the last part cannot carry the total (the gap R1 closes)').toBe(false);
    expect(after.some((l) => l.includes('9,000')), 'with the pages the last part carries it').toBe(true);
  });
});
