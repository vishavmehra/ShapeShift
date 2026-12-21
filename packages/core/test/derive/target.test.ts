// technical-doc §5.2: smallest allowed size whose predicted miss rate meets TARGET_ERROR_RATE.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { TARGET_ERROR_RATE, TARGET_SIZES_PX } from '../../src/config/thresholds';
import { CALIBRATION_REF_WIDTH_PX, requiredWidthPx, targetPxForError } from '../../src/derive/target';

const unit = fc.double({ min: 0, max: 1, noNaN: true });

describe('targetPxForError', () => {
  it('always returns one of the allowed sizes', () => {
    fc.assert(
      fc.property(fc.double(), (e) => {
        expect(TARGET_SIZES_PX).toContain(targetPxForError(e));
      }),
    );
  });

  it('never shrinks as the miss rate grows', () => {
    fc.assert(
      fc.property(unit, unit, (x, y) => {
        const [lo, hi] = x <= y ? [x, y] : [y, x];
        expect(targetPxForError(hi)).toBeGreaterThanOrEqual(targetPxForError(lo));
      }),
      { numRuns: 1000 },
    );
  });

  it('a pointer already at the target miss rate needs the reference width', () => {
    expect(requiredWidthPx(TARGET_ERROR_RATE)).toBeCloseTo(CALIBRATION_REF_WIDTH_PX, 9);
  });

  it('is the smallest size that reaches the required width', () => {
    fc.assert(
      fc.property(unit, (e) => {
        const w = targetPxForError(e);
        const need = requiredWidthPx(e);
        const largest = TARGET_SIZES_PX[TARGET_SIZES_PX.length - 1] ?? 0;
        if (need <= largest) expect(w).toBeGreaterThanOrEqual(need);
        const smaller = TARGET_SIZES_PX.filter((s) => s < w);
        for (const s of smaller) expect(s).toBeLessThan(need);
      }),
    );
  });

  it('spans the whole size range', () => {
    expect(targetPxForError(0)).toBe(TARGET_SIZES_PX[0]);
    expect(targetPxForError(1)).toBe(TARGET_SIZES_PX[TARGET_SIZES_PX.length - 1]);
    const sizes = [0.001, 0.01, 0.04, 0.08, 0.2].map(targetPxForError);
    expect(sizes).toEqual([...sizes].sort((p, q) => p - q));
    expect(new Set(sizes).size).toBeGreaterThanOrEqual(3);
  });

  it('treats NaN as unknown and fails safe to the largest size', () => {
    expect(targetPxForError(Number.NaN)).toBe(TARGET_SIZES_PX[TARGET_SIZES_PX.length - 1]);
  });
});
