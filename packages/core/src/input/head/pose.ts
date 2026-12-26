// From the face mesh to one number pair: the nose tip relative to the face centre, in face widths
// (models §10A). Relative to the face, so walking sideways or leaning closer moves it little and turning
// or tipping the head moves it a lot. Pure. Nothing here keeps a landmark: one call in, one pose out (R6).
// VERIFY IN BROWSER: these are the MediaPipe 468-point face mesh indices (1 nose tip, 10 forehead top,
// 152 chin, 234 and 454 the cheek edges). Check them against the Face Landmarker's canonical mesh.
import { HEAD_MIN_FACE_WIDTH } from './config';
import type { Landmark } from './types';

export interface Pose {
  readonly x: number;
  readonly y: number;
}

const NOSE_TIP = 1;
const FOREHEAD = 10;
const CHIN = 152;
const CHEEK_A = 234;
const CHEEK_B = 454;

/** Null when the mesh is incomplete, not a number, or the face is too small in the picture to trust. */
export function poseFromLandmarks(lm: readonly Landmark[], minFaceWidth: number = HEAD_MIN_FACE_WIDTH): Pose | null {
  const nose = lm[NOSE_TIP];
  const top = lm[FOREHEAD];
  const chin = lm[CHIN];
  const a = lm[CHEEK_A];
  const b = lm[CHEEK_B];
  if (nose === undefined || top === undefined || chin === undefined || a === undefined || b === undefined) return null;
  const width = Math.abs(b.x - a.x);
  const cx = (a.x + b.x) / 2;
  const cy = (top.y + chin.y) / 2;
  const pose = { x: (nose.x - cx) / width, y: (nose.y - cy) / width };
  return width >= minFaceWidth && Number.isFinite(pose.x) && Number.isFinite(pose.y) ? pose : null;
}
