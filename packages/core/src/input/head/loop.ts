// BROWSER ONLY. The head pointer, end to end: opt-in start, calibration, a frame loop, a press. It is the
// only place that joins the camera, the landmarker and the page; every decision is in the pure modules
// (pipeline.ts and what it holds), so this file only moves data between them.
//   - OFF by default (HEAD_POINTER_DEFAULT_ON): `start()` does nothing and asks for no camera unless the
//     flag is on, and the shell calls it only when the visitor chose the head pointer (2.5.4).
//   - The camera and the model open in `start()` and close in `stop()`. If `stop()` comes while they are
//     still opening, whatever opened is closed again (generation check); the camera is never left on.
//   - Frames are read on the main thread with requestVideoFrameCallback, so a hidden tab sends none.
//   - A press goes the way a pointer press does: `bus.note('head')`, then a click on the real control. The
//     catalog's own listener makes the Tap, the bus checks it (stale, busy), the flow and the runtime decide
//     (R2, R3). Dwell never reaches the dialog's accept: those controls are not targets (targets.ts), and
//     the press is dropped if the target moved away since the frame that selected it.
//   - Nothing is stored or logged: no frame, no pose, no calibration outlives `stop()` (R6).
// Proven in Chromium with a fake camera (tests/head/head.pw.ts): requestVideoFrameCallback fires for a
// detached, muted, playing <video> fed from getUserMedia, and stop() ends every track.
// VERIFY IN BROWSER: the same in Firefox and Safari, and that a stopped track turns the camera light off.
import type { IntentBus } from '../intent-bus';
import { openCamera, type CameraResult, type MediaDevicesLike } from './camera';
import { HEAD_CALIBRATION_SAMPLES, HEAD_FPS_TARGET, HEAD_POINTER_DEFAULT_ON, HEAD_TARGETS_MAX_AGE_MS } from './config';
import { loadLandmarker, type HeadAssets, type HeadLandmarker, type LandmarkerDeps } from './landmarker';
import type { FpsGovernor } from './fps-governor';
import { stillCaptured } from './magnet';
import { createPipeline, DEFAULT_PIPELINE, type PipelineParams } from './pipeline';
import { poseFromLandmarks, type Pose } from './pose';
import type { Painter } from './ring';
import type { TargetIndex } from './targets';
import type { HeadStatus, HeadTarget, Point, Viewport } from './types';

export interface HeadVideo {
  srcObject: unknown;
  muted: boolean;
  playsInline: boolean;
  play(): Promise<void>;
  pause(): void;
  requestVideoFrameCallback(callback: (now: number) => void): number;
  cancelVideoFrameCallback(handle: number): void;
}

/** The frame-rate governor and the clock it reads (T-501): off when absent, so every frame the camera sends is read at the target rate. */
export interface HeadPace {
  readonly governor: FpsGovernor;
  /** Milliseconds, on the same timeline as the frame callback's timestamp (`performance.now`). */
  readonly clock: () => number;
}

export interface HeadDeps {
  /** The feature flag; defaults to off. */
  readonly enabled?: boolean;
  readonly assets: HeadAssets;
  readonly landmarker: LandmarkerDeps;
  /** `navigator.mediaDevices`. */
  readonly devices: MediaDevicesLike | undefined;
  /** A muted <video> that is never shown. */
  readonly video: HeadVideo;
  readonly targets: TargetIndex;
  readonly viewport: () => Viewport;
  readonly bus: Pick<IntentBus, 'note'>;
  readonly paint: Painter;
  readonly reducedMotion: () => boolean;
  /** Called on every change of status, never with a position. */
  readonly onStatus: (status: HeadStatus) => void;
  /** The model failed its hash check: the pointer stays off. Called once per start, with nothing about the file (models.md section 6). */
  readonly onRefused?: () => void;
  /** Calls back with true when the tab is hidden and false when it shows again; returns the unsubscribe. */
  readonly watchHidden?: (onChange: (hidden: boolean) => void) => () => void;
  /** The visitor's gain (an ability setting), clamped to the documented range. */
  readonly gain?: number;
  readonly params?: PipelineParams;
  /** Drops the rate when the loop's own work goes over its CPU budget (performance.md 6.2). */
  readonly pace?: HeadPace;
}

export type StartResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: 'disabled' | 'bad-config' | 'model-integrity' | 'unavailable' | 'denied' | 'stopped' };

export interface HeadPointer {
  start(): Promise<StartResult>;
  /** Closes the camera and the model and forgets the calibration. */
  stop(): void;
  /** Closes the camera and keeps the model and the calibration. */
  pause(): void;
  resume(): Promise<boolean>;
  recalibrate(): void;
  status(): HeadStatus;
}

// A frame may arrive a little early (timer jitter); it is still taken when it is at least this share of the gap.
const GAP_SHARE = 0.9;

export function createHeadPointer(d: HeadDeps): HeadPointer {
  const params = d.params ?? DEFAULT_PIPELINE;
  const pipeline = createPipeline(params);
  let status: HeadStatus = 'off';
  let lm: HeadLandmarker | undefined;
  let cam: Extract<CameraResult, { ok: true }> | undefined;
  let handle: number | undefined;
  let generation = 0;
  let autoPaused = false;
  let unwatch: (() => void) | undefined;
  let samples: Pose[] = [];
  let lastTick = Number.NEGATIVE_INFINITY;
  let seen: readonly HeadTarget[] = [];
  let seenAt = Number.NEGATIVE_INFINITY;

  const set = (s: HeadStatus): void => {
    if (s === status) return;
    status = s;
    d.onStatus(s);
  };

  function release(): void {
    if (handle !== undefined) d.video.cancelVideoFrameCallback(handle);
    handle = undefined;
    cam?.stop();
    cam = undefined;
    d.video.pause();
    d.video.srcObject = null;
    d.paint.clear();
  }

  function press(id: string, at: Point): void {
    const now = d.targets.collect(); // read the page again: it may have moved since the frame that chose this
    const t = now.find((x) => x.id === id);
    if (t === undefined || !stillCaptured(at, t, params.magnet)) return;
    d.bus.note('head');
    d.targets.press(id);
  }

  function tick(nowMs: number): void {
    handle = d.video.requestVideoFrameCallback(tick);
    const gap = (d.pace?.governor.gapMs() ?? 1000 / HEAD_FPS_TARGET) * GAP_SHARE;
    if (nowMs - lastTick < gap) return;
    lastTick = nowMs;
    const began = d.pace?.clock();
    try {
      const mesh = lm?.detect(d.video, nowMs) ?? null;
      const pose = mesh === null ? null : poseFromLandmarks(mesh);
      if (pipeline.calibration() === null) {
        // A window of the last frames: calibration is taken as soon as the head has been still for all of them.
        samples = pose === null ? [] : [...samples, pose].slice(-HEAD_CALIBRATION_SAMPLES);
        if (samples.length === HEAD_CALIBRATION_SAMPLES && pipeline.calibrate(samples, d.gain).ok) {
          samples = [];
          set('tracking');
        }
        return;
      }
      if (nowMs - seenAt >= HEAD_TARGETS_MAX_AGE_MS) {
        seen = d.targets.collect();
        seenAt = nowMs;
      }
      const out = pipeline.frame({ t: nowMs, pose, viewport: d.viewport(), targets: seen });
      set(out.lost ? 'lost' : 'tracking');
      d.paint.draw(out.pointer, out.progress, d.reducedMotion());
      if (out.fired !== null) press(out.fired, out.pointer);
    } catch {
      // Fail closed: a broken frame stops the camera rather than leave it on with nothing watching it.
      stop();
      set('unavailable');
    } finally {
      if (d.pace !== undefined && began !== undefined) d.pace.governor.record(began, d.pace.clock() - began);
    }
  }

  async function begin(gen: number): Promise<boolean> {
    if (cam === undefined) return false;
    d.video.srcObject = cam.stream;
    d.video.muted = true;
    d.video.playsInline = true;
    try {
      await d.video.play();
    } catch {
      return false;
    }
    if (gen !== generation) return false;
    pipeline.reset();
    d.pace?.governor.reset();
    samples = [];
    seenAt = Number.NEGATIVE_INFINITY;
    set(pipeline.calibration() === null ? 'calibrating' : 'tracking');
    handle = d.video.requestVideoFrameCallback(tick);
    return true;
  }

  function stop(): void {
    generation += 1;
    unwatch?.();
    unwatch = undefined;
    autoPaused = false;
    release();
    lm?.close();
    lm = undefined;
    pipeline.recalibrate();
    set('off');
  }

  function suspend(): void {
    if (status === 'off' || status === 'paused' || lm === undefined) return;
    generation += 1;
    release();
    pipeline.reset();
    set('paused');
  }

  async function resume(): Promise<boolean> {
    if (status !== 'paused' || lm === undefined) return false;
    const gen = (generation += 1);
    set('loading');
    const opened = await openCamera(d.devices);
    if (gen !== generation) {
      if (opened.ok) opened.stop();
      return false;
    }
    if (!opened.ok) {
      stop();
      set(opened.reason);
      return false;
    }
    cam = opened;
    if (await begin(gen)) return true;
    if (gen === generation) {
      stop();
      set('unavailable');
    } else release();
    return false;
  }

  async function start(): Promise<StartResult> {
    if (!(d.enabled ?? HEAD_POINTER_DEFAULT_ON)) return { ok: false, reason: 'disabled' };
    if (status !== 'off' && status !== 'denied' && status !== 'unavailable') return { ok: true };
    const gen = (generation += 1);
    set('loading');
    const loaded = await loadLandmarker(d.assets, d.landmarker);
    if (gen !== generation) {
      if (loaded.ok) loaded.landmarker.close();
      return { ok: false, reason: 'stopped' };
    }
    if (!loaded.ok) {
      set('unavailable');
      if (loaded.reason === 'model-integrity') {
        try {
          d.onRefused?.();
        } catch {
          /* an observer that throws changes nothing */
        }
      }
      return { ok: false, reason: loaded.reason };
    }
    const opened = await openCamera(d.devices);
    if (gen !== generation) {
      loaded.landmarker.close();
      if (opened.ok) opened.stop();
      return { ok: false, reason: 'stopped' };
    }
    if (!opened.ok) {
      loaded.landmarker.close();
      set(opened.reason);
      return { ok: false, reason: opened.reason };
    }
    lm = loaded.landmarker;
    cam = opened;
    if (!(await begin(gen))) {
      if (gen === generation) {
        stop();
        set('unavailable');
        return { ok: false, reason: 'unavailable' };
      }
      release();
      return { ok: false, reason: 'stopped' };
    }
    unwatch = d.watchHidden?.((hidden) => {
      if (hidden && status !== 'off' && status !== 'paused') {
        autoPaused = true;
        suspend();
      } else if (!hidden && autoPaused) {
        autoPaused = false;
        void resume();
      }
    });
    return { ok: true };
  }

  return {
    start,
    stop,
    pause() {
      autoPaused = false;
      suspend();
    },
    resume,
    recalibrate() {
      if (status === 'off' || status === 'paused') return;
      pipeline.recalibrate();
      samples = [];
      set('calibrating');
    },
    status: () => status,
  };
}
