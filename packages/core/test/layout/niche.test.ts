// Niche selection (layout/niche.ts, T-664): the label the build search writes, and the pick of one step's layout by it.
// Exact and never a guess: no entry, two layouts for one label, or a split layout with a page missing give nothing.
import { describe, expect, it } from 'vitest';
import { layoutFor, nicheLabel, type BuildEntry } from '../../src/layout/niche';

const entry = (planHash: string, step: string, labels: string[], page?: { index: number; count: number }): BuildEntry => ({
  planHash,
  step,
  for: labels,
  ...(page ? { page } : {}),
});
const L = 'C3/b2@390x844';

describe('nicheLabel', () => {
  it('is <class>/b<bin>@<W>x<H>, the label shapeshift build writes', () => {
    expect(nicheLabel('C3', 2, { width: 390, height: 844 })).toBe(L);
    expect(nicheLabel('C10', 1, { width: 1440, height: 900 })).toBe('C10/b1@1440x900');
  });
});

describe('layoutFor', () => {
  it('picks the one plan of the step that serves the label', () => {
    expect(layoutFor([entry('h1', 'dates', [L, 'C3/b1@390x844']), entry('h2', 'review', [L])], 'dates', L)).toEqual(['h1']);
  });

  it('gives every page of a split step, in page order, however the entries are listed', () => {
    const pages = [entry('p1', 'guest_details', [L], { index: 1, count: 2 }), entry('p0', 'guest_details', [L], { index: 0, count: 2 })];
    expect(layoutFor(pages, 'guest_details', L)).toEqual(['p0', 'p1']);
  });

  it.each([
    ['no entry has the label', [entry('h1', 'dates', ['C3/b1@390x844'])]],
    ['another step has it', [entry('h1', 'review', [L])]],
    ['a page of a split layout is missing', [entry('p0', 'dates', [L], { index: 0, count: 2 })]],
    ['the pages do not count the same', [entry('p0', 'dates', [L], { index: 0, count: 2 }), entry('p1', 'dates', [L], { index: 1, count: 3 })]],
    ['two layouts claim the label', [entry('h1', 'dates', [L]), entry('h2', 'dates', [L])]],
    ['two entries claim the same page', [entry('p0', 'dates', [L], { index: 0, count: 2 }), entry('q0', 'dates', [L], { index: 0, count: 2 })]],
  ])('gives nothing when %s', (_name, entries) => {
    expect(layoutFor(entries, 'dates', L)).toBeUndefined();
  });

  it('a hold variant is a different label: the plain label never picks it, and it never picks the plain one', () => {
    const held = `${L}+hold(hold_room)`;
    const entries = [entry('plain', 'guest_details', [L]), entry('held', 'guest_details', [held])];
    expect(layoutFor(entries, 'guest_details', L)).toEqual(['plain']);
    expect(layoutFor(entries, 'guest_details', held)).toEqual(['held']);
  });
});
