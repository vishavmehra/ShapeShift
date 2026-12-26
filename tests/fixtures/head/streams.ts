/**
 * Head landmark streams (gaps T-556, T-546, T-547; testing.md §12). Made by code, not recorded: a stream is a list of frames at the
 * head loop's rate (HEAD_FPS_TARGET), each a 468-point face mesh (the same builder the head unit tests use) or no face at all. Nothing is
 * committed, so the folder stays far under the 2 MB cap (assets.md A-15); a recorded stream would be a person's face geometry, which the
 * repository must not hold (R6), so there is none. Deterministic: the same arguments give the same frames.
 */
import { HEAD_FPS_TARGET } from '../../../packages/core/src/config/thresholds';
import type { Pose } from '../../../packages/core/src/input/head/pose';
import type { Landmark } from '../../../packages/core/src/input/head/types';
import { mesh } from '../../../packages/core/test/input/head/fixtures';

export interface LandmarkFrame {
  /** Milliseconds from the start of the stream, on a clock that only goes forward. */
  readonly t: number;
  /** Null: the camera saw no face in this frame. */
  readonly landmarks: readonly Landmark[] | null;
}

/** Frame spacing, ms. */
export const FRAME_MS = 1000 / HEAD_FPS_TARGET;
/** A face this wide (a share of the picture) is well above HEAD_MIN_FACE_WIDTH. */
export const FACE_WIDTH = 0.3;

const at = (i: number, nose: Pose, width: number): LandmarkFrame => ({ t: i * FRAME_MS, landmarks: mesh(nose, width) });

/** The head held still, nose at `nose` (face widths from the face centre; 0, 0 is straight ahead). */
export const steady = (frames: number, nose: Pose = { x: 0, y: 0 }, width: number = FACE_WIDTH): LandmarkFrame[] =>
  Array.from({ length: frames }, (_, i) => at(i, nose, width));

/** The head turning evenly from `from` to `to` (both ends included). */
export const sweep = (frames: number, from: Pose, to: Pose, width: number = FACE_WIDTH): LandmarkFrame[] =>
  Array.from({ length: frames }, (_, i) => {
    const k = frames < 2 ? 0 : i / (frames - 1);
    return at(i, { x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k }, width);
  });

/** A small tremor round `nose`: every coordinate moves by at most `amplitude`. A fixed linear-congruential sequence, so a run repeats. */
export function tremor(frames: number, nose: Pose, amplitude: number, seed = 1, width: number = FACE_WIDTH): LandmarkFrame[] {
  let s = seed >>> 0;
  const next = (): number => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0; // Numerical Recipes constants: only repeatable, not statistically strong
    return (s / 0x1_0000_0000) * 2 - 1; // -1 to 1
  };
  return Array.from({ length: frames }, (_, i) => at(i, { x: nose.x + next() * amplitude, y: nose.y + next() * amplitude }, width));
}

/** The same stream with no face in `count` frames from `from` on (the visitor looks away, or leaves). */
export const withFaceLost = (frames: readonly LandmarkFrame[], from: number, count: number): LandmarkFrame[] =>
  frames.map((f, i) => (i >= from && i < from + count ? { t: f.t, landmarks: null } : f));
