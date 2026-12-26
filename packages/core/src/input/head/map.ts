// Pose to pointer (models §10A "Mapping"): linear from the calibrated neutral centre to the viewport,
// times a gain, clamped to the viewport. Pure.
//   calibrate: the visitor looks at the middle of the screen; the median of ~1 s of poses is the centre.
//              A head that moved too much, or too few frames, gives no calibration (ask again).
//   mapPose:   pointer = viewport centre + mirror x (pose - centre) / half-range x gain x half the viewport.
// The camera sees the visitor mirrored, so turning right moves the nose left in the picture: x is flipped
// (`mirror`). The result is always inside the viewport, for any input (PR-H4).
import {
  HEAD_CALIBRATION_MAX_SPREAD,
  HEAD_CALIBRATION_SAMPLES,
  HEAD_GAIN,
  HEAD_GAIN_MAX,
  HEAD_GAIN_MIN,
  HEAD_POSE_HALF_RANGE,
} from './config';
import type { Pose } from './pose';
import type { Point, Viewport } from './types';

export interface Calibration {
  readonly cx: number;
  readonly cy: number;
  readonly gain: number;
}

export type CalibrationResult =
  | { readonly ok: true; readonly calibration: Calibration }
  | { readonly ok: false; readonly reason: 'few' | 'moving' };

export interface CalibrateOptions {
  readonly gain?: number;
  readonly minSamples?: number;
  readonly maxSpread?: number;
}

const clampGain = (g: number | undefined): number =>
  g === undefined || !Number.isFinite(g) ? HEAD_GAIN : Math.min(HEAD_GAIN_MAX, Math.max(HEAD_GAIN_MIN, g));

function median(xs: readonly number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 === 1 ? (s[m] as number) : ((s[m - 1] as number) + (s[m] as number)) / 2;
}

const spread = (xs: readonly number[]): number => Math.max(...xs) - Math.min(...xs);

export function calibrate(samples: readonly Pose[], o: CalibrateOptions = {}): CalibrationResult {
  const ok = samples.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
  if (ok.length < Math.max(1, o.minSamples ?? HEAD_CALIBRATION_SAMPLES)) return { ok: false, reason: 'few' };
  const xs = ok.map((p) => p.x);
  const ys = ok.map((p) => p.y);
  const limit = o.maxSpread ?? HEAD_CALIBRATION_MAX_SPREAD;
  if (spread(xs) > limit || spread(ys) > limit) return { ok: false, reason: 'moving' };
  return { ok: true, calibration: { cx: median(xs), cy: median(ys), gain: clampGain(o.gain) } };
}

export interface MapOptions {
  /** Pose units to the screen edge at gain 1. */
  readonly halfRange?: number;
  /** Flip x: the camera image is mirrored. */
  readonly mirror?: boolean;
}

const unit = (v: number): number => Math.min(1, Math.max(-1, v));

/** The viewport pixel the head points at. Never outside `[0, w - 1] x [0, h - 1]`, whatever the numbers. */
export function mapPose(pose: Pose, cal: Calibration, vp: Viewport, o: MapOptions = {}): Point {
  const w = Number.isFinite(vp.w) ? Math.max(0, vp.w - 1) : 0;
  const h = Number.isFinite(vp.h) ? Math.max(0, vp.h - 1) : 0;
  const half = o.halfRange ?? HEAD_POSE_HALF_RANGE;
  const k = clampGain(cal.gain) / (half > 0 && Number.isFinite(half) ? half : HEAD_POSE_HALF_RANGE);
  const sign = o.mirror === false ? 1 : -1;
  // A pose that is not a number points at the centre: no signal means no movement.
  const dx = Number.isFinite(pose.x - cal.cx) ? pose.x - cal.cx : 0;
  const dy = Number.isFinite(pose.y - cal.cy) ? pose.y - cal.cy : 0;
  // Clamped to a unit offset first, so an overflow cannot turn into NaN against a zero-size viewport.
  return { x: w / 2 + unit(sign * dx * k) * (w / 2), y: h / 2 + unit(dy * k) * (h / 2) };
}
