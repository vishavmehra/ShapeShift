// One frame in, one decision out: pose -> pointer -> filter -> magnet -> dwell. Pure apart from the
// state it keeps between frames (the filter, the held target, the dwell). No clock, no DOM, no camera:
// the loop feeds it frames, so a test can drive a whole session with arrays of numbers.
// Rules it adds on top of the parts:
//   - no calibration yet means no pointer movement and no dwell;
//   - no face this frame freezes the pointer and cancels any dwell: a press never completes on a frame
//     that could not see the visitor;
//   - no face for HEAD_LOST_FACE_MS also drops the filter and the held target, so the pointer does not
//     glide from where it was when the face comes back.
import { HEAD_LOST_FACE_MS } from './config';
import { DEFAULT_ONE_EURO, createPointFilter, type OneEuroParams } from './filter';
import { calibrate as calibrateSamples, mapPose, type Calibration, type CalibrationResult, type MapOptions } from './map';
import { DEFAULT_MAGNET, snapToTarget, type MagnetParams } from './magnet';
import { DEFAULT_DWELL, DWELL_START, dwellStep, type DwellParams, type DwellState } from './dwell';
import type { Pose } from './pose';
import type { HeadTarget, Point, Viewport } from './types';

export interface PipelineParams {
  readonly filter: OneEuroParams;
  readonly magnet: MagnetParams;
  readonly dwell: DwellParams;
  readonly map: MapOptions;
  readonly lostFaceMs: number;
}

export const DEFAULT_PIPELINE: PipelineParams = {
  filter: DEFAULT_ONE_EURO,
  magnet: DEFAULT_MAGNET,
  dwell: DEFAULT_DWELL,
  map: {},
  lostFaceMs: HEAD_LOST_FACE_MS,
};

export interface Frame {
  /** Milliseconds on any clock that only goes forward. */
  readonly t: number;
  /** Null when no face was found in this frame. */
  readonly pose: Pose | null;
  readonly viewport: Viewport;
  readonly targets: readonly HeadTarget[];
}

export interface FrameOut {
  /** Where to draw the pointer: on the captured target's centre, else where the head points. */
  readonly pointer: Point;
  /** The captured target, or null. */
  readonly target: string | null;
  /** 0 to 1 while a dwell runs. */
  readonly progress: number;
  /** The target selected on this frame, once per dwell. */
  readonly fired: string | null;
  /** A face was seen in this frame. */
  readonly face: boolean;
  /** No face for `lostFaceMs` or more. */
  readonly lost: boolean;
}

export interface Pipeline {
  frame(f: Frame): FrameOut;
  /** Reads the visitor's neutral pose; on success the pipeline starts to track. */
  calibrate(samples: readonly Pose[], gain?: number): CalibrationResult;
  calibration(): Calibration | null;
  /** Forget the calibration (the visitor asks to calibrate again). */
  recalibrate(): void;
  /** Forget everything between frames but keep the calibration (a pause). */
  reset(): void;
}

export function createPipeline(params: PipelineParams = DEFAULT_PIPELINE): Pipeline {
  const filter = createPointFilter(params.filter);
  let cal: Calibration | null = null;
  let held: string | null = null;
  let dwell: DwellState = DWELL_START;
  let pointer: Point | undefined;
  let lastSeen: number | undefined;

  const reset = (): void => {
    filter.reset();
    held = null;
    dwell = DWELL_START;
    pointer = undefined;
    lastSeen = undefined;
  };
  const centre = (v: Viewport): Point => ({ x: Math.max(0, v.w - 1) / 2, y: Math.max(0, v.h - 1) / 2 });
  const idle = (v: Viewport, face: boolean, lost: boolean): FrameOut => ({
    pointer: pointer ?? centre(v),
    target: null,
    progress: 0,
    fired: null,
    face,
    lost,
  });

  return {
    frame(f) {
      if (cal === null) return idle(f.viewport, f.pose !== null, false);
      if (f.pose === null || !Number.isFinite(f.t)) {
        dwell = dwellStep(dwell, { t: f.t, target: null }, params.dwell).state;
        const lost = lastSeen === undefined || f.t - lastSeen >= params.lostFaceMs;
        if (lost) {
          filter.reset();
          held = null;
        }
        return idle(f.viewport, false, lost);
      }
      if (lastSeen !== undefined && f.t - lastSeen >= params.lostFaceMs) {
        filter.reset();
        held = null;
      }
      lastSeen = f.t;
      const smooth = filter.next(mapPose(f.pose, cal, f.viewport, params.map), f.t);
      const snap = snapToTarget(smooth, f.targets, held, params.magnet);
      held = snap.id;
      const out = dwellStep(dwell, { t: f.t, target: snap.id }, params.dwell);
      dwell = out.state;
      pointer = snap.point;
      return { pointer: snap.point, target: snap.id, progress: out.progress, fired: out.fired, face: true, lost: false };
    },
    calibrate(samples, gain) {
      const r = calibrateSamples(samples, gain === undefined ? {} : { gain });
      if (r.ok) {
        cal = r.calibration;
        reset();
      }
      return r;
    },
    calibration: () => cal,
    recalibrate() {
      cal = null;
      reset();
    },
    reset,
  };
}
