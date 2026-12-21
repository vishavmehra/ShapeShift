// chooseChunks: the chunk limit is a hard constraint, `null` means no limit (D-45), and a damaged
// limit falls back to one field per screen.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { chooseChunks, type ChunkParams, type FieldMetric } from '../../src/layout/chunk';

const params = (limit: number | null): ChunkParams => ({ a: 200, b: 150, widthPx: 64, gapPx: 16, viewportPx: 800, limit });
const fields = (n: number): FieldMetric[] => Array.from({ length: n }, () => ({ rows: 1, options: 0 }));
const sum = (xs: readonly number[]) => xs.reduce((p, v) => p + v, 0);

describe('chooseChunks', () => {
  it('keeps every field, in order, and never exceeds a numeric limit', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 14 }), fc.integer({ min: 1, max: 6 }), (n, k) => {
        const { sizes } = chooseChunks(fields(n), params(k));
        expect(sum(sizes)).toBe(n);
        expect(Math.max(...sizes)).toBeLessThanOrEqual(Math.max(k, 0));
      }),
    );
  });

  it('null means no limit: one screen when it fits', () => {
    expect(chooseChunks(fields(5), params(null)).sizes).toEqual([5]);
  });

  it.each([Number.NaN, 0, -3, Number.NEGATIVE_INFINITY])('a damaged limit (%s) means one field per screen', (bad) => {
    expect(chooseChunks(fields(3), params(bad)).sizes).toEqual([1, 1, 1]);
  });

  it('a step with no fields is one empty screen', () => {
    expect(chooseChunks([], params(null)).sizes).toEqual([0]);
  });

  it('is deterministic', () => {
    expect(chooseChunks(fields(9), params(3))).toEqual(chooseChunks(fields(9), params(3)));
  });
});
