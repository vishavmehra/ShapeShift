// The "next elite" rung of the failure ladder (audit/next-elite.ts; T-236, T-257): same class and viewport, other motor-slope bins, nearest first,
// whole layouts only, never a refused plan, never another class.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { nextElites } from '../../src/audit/next-elite';
import type { BuildEntry } from '../../src/layout/niche';

const entry = (planHash: string, step: string, labels: string[], page?: { index: number; count: number }): BuildEntry => ({
  planHash,
  step,
  for: labels,
  ...(page ? { page } : {}),
});
const at = (cls: string, bin: number, extra = ''): string => `${cls}/b${bin}@390x844${extra}`;
const hashesOf = (found: ReturnType<typeof nextElites>): string[][] => found.map((f) => [...f.hashes]);

describe('nextElites', () => {
  const entries = [entry('h1', 'dates', [at('C3', 1)]), entry('h2', 'dates', [at('C3', 2)]), entry('h3', 'dates', [at('C3', 3)]), entry('h4', 'dates', [at('C3', 4)])];

  it('offers the other bins of the class, nearest first, the higher bin first at equal distance', () => {
    expect(nextElites(entries, 'dates', at('C3', 2), ['h2']).map((f) => f.label)).toEqual([at('C3', 3), at('C3', 1), at('C3', 4)]);
    expect(nextElites(entries, 'dates', at('C3', 4), ['h4']).map((f) => f.label)).toEqual([at('C3', 3), at('C3', 2), at('C3', 1)]);
  });

  it('never offers the label it was asked about, or a layout that shares a plan with one that failed', () => {
    const shared = [entry('same', 'dates', [at('C3', 2), at('C3', 3)]), entry('other', 'dates', [at('C3', 1)])];
    expect(hashesOf(nextElites(shared, 'dates', at('C3', 2), ['same']))).toEqual([['other']]);
  });

  it('offers a plan that serves several labels once', () => {
    const shared = [entry('one', 'dates', [at('C3', 1), at('C3', 3)]), entry('two', 'dates', [at('C3', 2)])];
    expect(hashesOf(nextElites(shared, 'dates', at('C3', 2), ['two']))).toEqual([['one']]);
  });

  it('never offers another structural class, another viewport or another step', () => {
    const mixed = [
      entry('c4', 'dates', [at('C4', 1)]),
      entry('big', 'dates', ['C3/b1@1440x900']),
      entry('nights', 'nights', [at('C3', 1)]),
      entry('ok', 'dates', [at('C3', 3)]),
    ];
    expect(hashesOf(nextElites(mixed, 'dates', at('C3', 2), []))).toEqual([['ok']]);
  });

  it('keeps a hold variant with its own kind: the same hold, another bin', () => {
    const hold = '+hold(release)';
    const held = [entry('a', 'room', [at('C3', 2, hold)]), entry('b', 'room', [at('C3', 3, hold)]), entry('c', 'room', [at('C3', 3)])];
    expect(hashesOf(nextElites(held, 'room', at('C3', 2, hold), ['a']))).toEqual([['b']]);
  });

  it('gives a split layout page by page in order, and skips one with a page missing', () => {
    const split = [
      entry('p1', 'guests', [at('C3', 3)], { index: 1, count: 2 }),
      entry('p0', 'guests', [at('C3', 3)], { index: 0, count: 2 }),
      entry('q0', 'guests', [at('C3', 1)], { index: 0, count: 2 }),
    ];
    expect(hashesOf(nextElites(split, 'guests', at('C3', 2), []))).toEqual([['p0', 'p1']]);
  });

  it.each(['', 'C3', 'C3/b2', 'b2@390x844', 'C3/bx@390x844', '390x844'])('%j is not a niche label: nothing is offered', (label) => {
    expect(nextElites(entries, 'dates', label, [])).toEqual([]);
  });

  it('is empty when nothing else was shipped for the class', () => {
    expect(nextElites([entry('only', 'dates', [at('C3', 2)])], 'dates', at('C3', 2), [])).toEqual([]);
  });

  it('property: whatever was shipped, every layout offered is whole, of the same class and viewport, not refused and not repeated', () => {
    const label = fc.record({ cls: fc.constantFrom('C1', 'C3', 'C10'), bin: fc.integer({ min: 1, max: 4 }), view: fc.constantFrom('390x844', '1440x900') });
    const make = fc.array(
      fc.record({ hash: fc.constantFrom('a', 'b', 'c', 'd', 'e'), labels: fc.array(label, { minLength: 1, maxLength: 3 }), page: fc.option(fc.constantFrom({ index: 0, count: 2 }, { index: 1, count: 2 }), { nil: undefined }) }),
      { maxLength: 12 },
    );
    fc.assert(
      fc.property(make, fc.subarray(['a', 'b', 'c', 'd', 'e']), label, (raw, refused, mine) => {
        const built = raw.map((r) => entry(r.hash, 'dates', r.labels.map((l) => `${l.cls}/b${l.bin}@${l.view}`), r.page));
        const home = `${mine.cls}/b${mine.bin}@${mine.view}`;
        const found = nextElites(built, 'dates', home, refused);
        const seen = new Set<string>();
        for (const f of found) {
          expect(f.label).not.toBe(home);
          expect(f.label.startsWith(`${mine.cls}/`)).toBe(true);
          expect(f.label.endsWith(`@${mine.view}`)).toBe(true);
          for (const h of f.hashes) expect(refused).not.toContain(h);
          expect(seen.has(f.hashes.join(','))).toBe(false);
          seen.add(f.hashes.join(','));
        }
      }),
      { numRuns: 300, seed: 20270111 },
    );
  });
});
