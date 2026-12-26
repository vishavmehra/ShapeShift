// ss-chart's data side (T-251): reading untrusted chart data and the generated summary. The drawing, the table and the
// order are proved in a browser by tests/one-step/ss-chart.pw.ts. Positive and negative cases for each rule.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { generatedSummary, hasPoints, readChartData } from '../../src/catalog/chart-parts';
import en from '../../src/copy/en.json';
import hi from '../../src/copy/hi.json';

const fmt = (n: number): string => new Intl.NumberFormat('en-IN').format(n);

describe('readChartData: peers are untrusted, so it never throws and never lets a non-number through', () => {
  it('reads the CRUSE chart fields', () => {
    const m = readChartData({ labels: ['A', 'B'], series: [{ name: 'S', values: [1, 2] }] });
    expect(m).toEqual({ labels: ['A', 'B'], series: [{ name: 'S', values: [1, 2] }], count: 2 });
  });

  it('a value that is not a finite number is "no value" (negative cases)', () => {
    const m = readChartData({ labels: [], series: [{ name: 'S', values: ['3', null, Number.NaN, Infinity, {}, [], true, 4] }] });
    expect(m.series[0]?.values).toEqual([undefined, undefined, undefined, undefined, undefined, undefined, undefined, 4]);
    expect(hasPoints(m)).toBe(true);
    expect(hasPoints(readChartData({ labels: ['A'], series: [{ name: 'S', values: ['x'] }] }))).toBe(false);
  });

  it('anything that is not an object, or has no lists, is an empty chart', () => {
    for (const input of [undefined, null, 5, 'text', [], { labels: 'x', series: 3 }]) {
      const m = readChartData(input);
      expect(m.count).toBe(0);
      expect(hasPoints(m)).toBe(false);
    }
  });

  it('property: for any JSON it does not throw, and every value is undefined or finite', () => {
    fc.assert(
      fc.property(fc.jsonValue(), (input) => {
        const m = readChartData(input);
        for (const s of m.series) for (const v of s.values) expect(v === undefined || Number.isFinite(v)).toBe(true);
        expect(m.count).toBeGreaterThanOrEqual(m.labels.length);
      }),
    );
  });

  it('property: for chart-shaped JSON, finite numbers survive unchanged and the count covers the longest series', () => {
    const series = fc.record({ name: fc.string(), values: fc.array(fc.integer({ min: -1e6, max: 1e6 }), { maxLength: 8 }) });
    fc.assert(
      fc.property(fc.array(fc.string(), { maxLength: 8 }), fc.array(series, { maxLength: 4 }), (labels, list) => {
        const m = readChartData({ labels, series: list });
        expect(m.series.map((s) => s.values)).toEqual(list.map((s) => s.values));
        expect(m.count).toBe(list.reduce((n, s) => Math.max(n, s.values.length), labels.length));
      }),
    );
  });
});

describe('generatedSummary: the highest and the lowest value only, nothing inferred', () => {
  const one = (values: number[], labels = values.map((_, i) => `L${i + 1}`)) => readChartData({ labels, series: [{ name: 'S', values }] });

  it('names the highest and the lowest with their labels', () => {
    expect(generatedSummary(one([4, 9, 2]))).toBe('Highest: L2: 9. Lowest: L3: 2.');
  });

  it('looks across every series', () => {
    const m = readChartData({ labels: ['A', 'B'], series: [{ name: 'S', values: [1, 5] }, { name: 'T', values: [8, 0] }] });
    expect(generatedSummary(m)).toBe('Highest: A: 8. Lowest: B: 0.');
  });

  it('one value is said once; no values is the empty sentence (negative cases)', () => {
    expect(generatedSummary(one([7], ['Only']))).toBe('Only value: Only: 7.');
    expect(generatedSummary(readChartData({}))).toBe(en['chart.empty'].text);
    expect(generatedSummary(readChartData({ labels: ['A'], series: [{ name: 'S', values: ['x'] }] }))).toBe(en['chart.empty'].text);
  });

  it('a label that is missing is its position, never "undefined"', () => {
    expect(generatedSummary(one([1, 2], []))).toBe('Highest: 2: 2. Lowest: 1: 1.');
  });

  it('property: the sentence carries the true maximum and minimum and never says undefined or NaN', () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: -1e6, max: 1e6 }), { minLength: 2, maxLength: 12 }), (values) => {
        const text = generatedSummary(one(values));
        expect(text).toContain(`: ${fmt(Math.max(...values))}. Lowest:`);
        expect(text.endsWith(`: ${fmt(Math.min(...values))}.`)).toBe(true);
        expect(text).not.toMatch(/undefined|NaN/u);
      }),
    );
  });
});

describe('copy: every chart key exists in English and Hindi with the same placeholders', () => {
  const keys = Object.keys(en).filter((k) => k.startsWith('chart.'));
  const tokens = (text: string): string[] => text.match(/⟦[NDPT][0-9]+⟧/gu) ?? [];
  const textOf = (table: Record<string, unknown>, key: string): string => {
    const entry = table[key];
    return typeof entry === 'object' && entry !== null && 'text' in entry && typeof entry.text === 'string' ? entry.text : '';
  };

  it('there are chart keys, and Hindi has each one (negative: a missing key fails)', () => {
    expect(keys.length).toBeGreaterThanOrEqual(9);
    expect(keys.filter((k) => textOf(hi, k) === '')).toEqual([]);
  });

  it('Hindi keeps the same placeholder tokens in the same order, because the catalog fills them by position', () => {
    for (const key of keys) expect(tokens(textOf(hi, key)), key).toEqual(tokens(textOf(en, key)));
  });
});
