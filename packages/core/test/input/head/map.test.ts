// Calibration and the pose-to-pointer mapping. PR-H4: the pointer is always inside the viewport.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { HEAD_GAIN } from '../../../src/input/head/config';
import { calibrate, mapPose, type Calibration } from '../../../src/input/head/map';
import type { Pose } from '../../../src/input/head/pose';
import { VP } from './fixtures';

const still = (n: number, at: Pose = { x: 0.02, y: -0.01 }, wobble = 0.005): Pose[] =>
  Array.from({ length: n }, (_, i) => ({ x: at.x + (i % 3) * wobble, y: at.y - (i % 2) * wobble }));
const CAL: Calibration = { cx: 0, cy: 0, gain: HEAD_GAIN };

describe('calibrate', () => {
  it('takes the median of a steady head as the neutral centre and the documented gain', () => {
    const r = calibrate(still(30));
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.calibration.cx).toBeCloseTo(0.025, 3);
      expect(r.calibration.gain).toBe(2.5);
    }
  });

  it('asks again when there are too few frames or the head moved', () => {
    expect(calibrate(still(10))).toEqual({ ok: false, reason: 'few' });
    expect(calibrate([])).toEqual({ ok: false, reason: 'few' });
    const moving = [...still(29), { x: 0.5, y: 0 }];
    expect(calibrate(moving)).toEqual({ ok: false, reason: 'moving' });
  });

  it('ignores frames that are not numbers, and counts only the rest', () => {
    expect(calibrate([...still(29), { x: Number.NaN, y: 0 }])).toEqual({ ok: false, reason: 'few' });
  });

  it('keeps the gain inside the documented range 1.5-4', () => {
    const gain = (g: number): number => (calibrate(still(30), { gain: g }) as { ok: true; calibration: Calibration }).calibration.gain;
    expect([gain(0.1), gain(99), gain(Number.NaN), gain(3)]).toEqual([1.5, 4, 2.5, 3]);
  });
});

describe('mapPose', () => {
  const mid = { x: (VP.w - 1) / 2, y: (VP.h - 1) / 2 };

  it('the neutral pose points at the middle of the viewport', () => {
    expect(mapPose({ x: 0, y: 0 }, CAL, VP)).toEqual(mid);
  });

  it('turning right (the nose moves left in the mirrored picture) moves the pointer right; down is down', () => {
    expect(mapPose({ x: -0.05, y: 0 }, CAL, VP).x).toBeGreaterThan(mid.x);
    expect(mapPose({ x: 0.05, y: 0 }, CAL, VP).x).toBeLessThan(mid.x);
    expect(mapPose({ x: 0, y: 0.05 }, CAL, VP).y).toBeGreaterThan(mid.y);
    expect(mapPose({ x: 0.05, y: 0 }, CAL, VP, { mirror: false }).x).toBeGreaterThan(mid.x);
  });

  it('a larger gain moves further for the same head movement', () => {
    const d = (gain: number): number => mapPose({ x: 0, y: 0.02 }, { ...CAL, gain }, VP).y - mid.y;
    expect(d(4)).toBeGreaterThan(d(1.5));
  });

  it('the edge is reached at half-range / gain, and not passed', () => {
    const edge = 0.25 / 2.5;
    expect(mapPose({ x: 0, y: edge }, CAL, VP).y).toBeCloseTo(VP.h - 1, 6);
    expect(mapPose({ x: 0, y: edge * 10 }, CAL, VP).y).toBe(VP.h - 1);
  });

  it('follows the calibrated centre, not zero', () => {
    const cal = { cx: 0.1, cy: -0.1, gain: 2.5 };
    expect(mapPose({ x: 0.1, y: -0.1 }, cal, VP)).toEqual(mid);
  });

  it('a viewport of nothing gives the origin', () => {
    expect(mapPose({ x: 1, y: 1 }, CAL, { w: 0, h: 0 })).toEqual({ x: 0, y: 0 });
  });
});

const num = fc.double(); // includes NaN, +-Infinity, +-0 and extremes
const inBounds = (p: { x: number; y: number }, vp: { w: number; h: number }): boolean =>
  p.x >= 0 && p.x <= Math.max(0, vp.w - 1) && p.y >= 0 && p.y <= Math.max(0, vp.h - 1);

describe('mapPose: properties', () => {
  const args = fc.tuple(
    fc.record({ x: num, y: num }),
    fc.record({ cx: num, cy: num, gain: num }),
    fc.record({ w: fc.integer({ min: 0, max: 8000 }), h: fc.integer({ min: 0, max: 8000 }) }),
    fc.boolean(),
  );

  it('PR-H4 positive: for any pose, calibration, gain, viewport and mirror, the pointer is inside the viewport', () => {
    fc.assert(fc.property(args, ([pose, cal, vp, mirror]) => inBounds(mapPose(pose, cal, vp, { mirror }), vp)), { numRuns: 1000 });
  });

  it('PR-H4 negative: a mapping with no clamp leaves the viewport, so the check can fail', () => {
    const raw = (pose: Pose, vp: { w: number; h: number }) => ({ x: vp.w / 2 + pose.x * 2.5 * vp.w, y: vp.h / 2 + pose.y * 2.5 * vp.h });
    expect(() =>
      fc.assert(fc.property(fc.record({ x: num, y: num }), fc.record({ w: fc.integer({ min: 1, max: 8000 }), h: fc.integer({ min: 1, max: 8000 }) }), (pose, vp) => inBounds(raw(pose, vp), vp))),
    ).toThrow();
  });

  it('moving the head further the same way never moves the pointer back', () => {
    fc.assert(
      fc.property(fc.double({ min: -1, max: 1, noNaN: true }), fc.double({ min: 0, max: 1, noNaN: true }), (a, d) => {
        const p = mapPose({ x: 0, y: a }, CAL, VP);
        const q = mapPose({ x: 0, y: a + d }, CAL, VP);
        return q.y >= p.y;
      }),
    );
  });
});
