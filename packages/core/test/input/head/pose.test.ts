// From the face mesh to a pose.
import { describe, expect, it } from 'vitest';
import { poseFromLandmarks } from '../../../src/input/head/pose';
import { mesh } from './fixtures';

describe('poseFromLandmarks', () => {
  it('reads the nose tip relative to the face centre, in face widths', () => {
    const p = poseFromLandmarks(mesh({ x: 0.1, y: -0.05 }));
    expect(p?.x).toBeCloseTo(0.1, 6);
    expect(p?.y).toBeCloseTo(-0.05, 6);
  });

  it('does not change when the whole face is the same shape at another size', () => {
    const near = poseFromLandmarks(mesh({ x: 0.1, y: 0 }, 0.5));
    const far = poseFromLandmarks(mesh({ x: 0.1, y: 0 }, 0.2));
    expect(near?.x).toBeCloseTo(far?.x ?? NaN, 6);
  });

  it('gives nothing for a short mesh, a face that is too small, or numbers that are not', () => {
    expect(poseFromLandmarks([])).toBeNull();
    expect(poseFromLandmarks(mesh({ x: 0, y: 0 }).slice(0, 300))).toBeNull();
    expect(poseFromLandmarks(mesh({ x: 0, y: 0 }, 0.05))).toBeNull();
    const bad = mesh({ x: 0, y: 0 });
    bad[1] = { x: Number.NaN, y: 0.5 };
    expect(poseFromLandmarks(bad)).toBeNull();
  });
});
