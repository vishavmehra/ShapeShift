// T-241 (b6b; SC 2.4.10, accessibility.md §9A "Sections: section headings everywhere"), on the real hotel, no browser.
// What is true in code: every page of every screen step, in every mode, has exactly one level-1 heading (the screen), and every group of every
// review page is named, which the catalog draws as the group's own level-2 heading (test/catalog/ss-review.pw.ts "each named group has a level-2
// heading"). Before 2026-12-25 the group name only labelled its Change button. The lean room page already has an h2 for the held room above the
// guest's fields (layout/compose.ts). What is NOT claimed: a one-purpose screen is one section under its h1, and the lean stay screen (dates, nights
// and guests merged by layout/merge.ts under one heading) is one section (accessibility.md §9A, b6b docs.txt).
import { describe, expect, it } from 'vitest';
import type { ScreenPlan } from '../../src/types';
import { MODES, plansOf, screenSteps } from './hotel-pages';

const h1Count = (p: ScreenPlan): number => p.nodes.filter((n) => (n.c === 'ss-heading' && n.level === 1) || (n.c === 'ss-review' && n.text !== undefined)).length;
/** Ids of the review groups with no name: sections the catalog could not give a heading. */
const unnamed = (p: ScreenPlan): string[] =>
  p.nodes.filter((n) => n.c === 'ss-review').flatMap((n) => (n.groups ?? []).filter((g) => g.label === undefined || g.label === '').map((g) => g.id));

describe('every shaped screen of the real hotel has its section headings', () => {
  for (const mode of MODES) {
    it(`${mode}: one h1 on every page of every screen step`, () => {
      expect(screenSteps.length).toBeGreaterThanOrEqual(7);
      for (const s of screenSteps) for (const plan of plansOf(s.id, mode)) expect({ step: s.id, h1: h1Count(plan) }).toEqual({ step: s.id, h1: 1 });
    });

    it(`${mode}: every group of the review is named, so each is a section with a heading`, () => {
      const pages = plansOf('review', mode);
      const groups = pages.flatMap((p) => p.nodes.filter((n) => n.c === 'ss-review').flatMap((n) => n.groups ?? []));
      expect(groups.length, 'the hotel review has stay, price and guest groups').toBeGreaterThanOrEqual(3);
      expect(pages.flatMap(unnamed)).toEqual([]);
    });
  }

  it('negative control: a group with no name is reported, so the check above is not empty', () => {
    const page = plansOf('review', 'lean')[0];
    if (page === undefined) throw new Error('no review page');
    const stripped: ScreenPlan = {
      ...page,
      nodes: page.nodes.map((n) => (n.c === 'ss-review' ? { ...n, groups: (n.groups ?? []).map((g) => ({ id: g.id, lines: g.lines })) } : n)),
    };
    expect(unnamed(stripped).length).toBeGreaterThanOrEqual(3);
    expect(unnamed(page)).toEqual([]);
  });
});
