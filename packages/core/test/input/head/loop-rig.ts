// A fake camera, fake MediaPipe and a fake page, wired into the real head pointer. Shared by the loop tests.
import { expect } from 'vitest';
import type { MediaDevicesLike } from '../../../src/input/head/camera';
import { HEAD_GAIN, HEAD_POSE_HALF_RANGE } from '../../../src/input/head/config';
import type { FaceLandmarkerLike, VisionModule } from '../../../src/input/head/landmarker';
import { createHeadPointer, type HeadDeps, type HeadPointer, type HeadVideo } from '../../../src/input/head/loop';
import type { Pose } from '../../../src/input/head/pose';
import { createTargetIndex, type TargetIndex } from '../../../src/input/head/targets';
import type { HeadStatus, Point } from '../../../src/input/head/types';
import { box, FakeEl, fakePage, mesh, poseAt, VP } from './fixtures';

export const K = HEAD_GAIN / HEAD_POSE_HALF_RANGE;
export const HASH = 'c'.repeat(64);
export const FRAME_MS = 34;
export const NEUTRAL: Pose = { x: 0, y: 0 };
export const AT_BTN = poseAt({ x: 500, y: 340 }, K);

export class FakeVideo implements HeadVideo {
  srcObject: unknown = null;
  muted = false;
  playsInline = false;
  playing = false;
  pending: ((now: number) => void) | undefined;
  private handle = 0;
  play = async (): Promise<void> => void (this.playing = true);
  pause = (): void => void (this.playing = false);
  requestVideoFrameCallback(cb: (now: number) => void): number {
    this.pending = cb;
    return ++this.handle;
  }
  cancelVideoFrameCallback(h: number): void {
    if (h === this.handle) this.pending = undefined;
  }
  step(now: number): void {
    const cb = this.pending;
    this.pending = undefined;
    cb?.(now);
  }
}

export interface Rig {
  readonly h: HeadPointer;
  readonly video: FakeVideo;
  readonly log: string[];
  readonly statuses: HeadStatus[];
  readonly state: { pose: Pose | null; t: number; media: number; vision: number; stopped: number; closed: number; draws: Array<{ at: Point; progress: number; reduced: boolean }>; cleared: number; reduced: boolean };
  readonly btn: FakeEl;
  frames(pose: Pose | null, n: number): void;
}

export function rig(o: { enabled?: boolean; digest?: string; mediaFails?: Error; hold?: Promise<void>; controls?: FakeEl[]; targets?: TargetIndex; drawFails?: boolean; onRefused?: () => void; pace?: HeadDeps['pace']; bus?: HeadDeps['bus']; watch?: (cb: (hidden: boolean) => void) => () => void } = {}): Rig {
  const log: string[] = [];
  const statuses: HeadStatus[] = [];
  const state: Rig['state'] = { pose: null, t: 1000, media: 0, vision: 0, stopped: 0, closed: 0, draws: [], cleared: 0, reduced: false };
  const video = new FakeVideo();
  const btn = new FakeEl(box(400, 300, 200, 80), [], 'btn');
  btn.click = (): void => void (log.push('click'), (btn.clicks += 1));
  const model: FaceLandmarkerLike = {
    detectForVideo: () => ({ faceLandmarks: state.pose === null ? [] : [mesh(state.pose)] }),
    close: () => void (state.closed += 1),
  };
  const vision: VisionModule = {
    FilesetResolver: { forVisionTasks: async () => ({}) },
    FaceLandmarker: { createFromOptions: async () => model },
  };
  const devices: MediaDevicesLike = {
    getUserMedia: async () => {
      state.media += 1;
      await o.hold;
      if (o.mediaFails !== undefined) throw o.mediaFails;
      return { getTracks: () => [{ stop: () => void (state.stopped += 1) }] };
    },
  };
  const page = fakePage(o.controls ?? [btn]);
  const deps: HeadDeps = {
    ...(o.enabled === undefined ? {} : { enabled: o.enabled }),
    assets: { wasmBase: '/m/wasm', modelUrl: '/m/face.task', modelSha256: HASH },
    landmarker: {
      origin: 'https://site.example',
      loadVision: async () => (state.vision++, vision),
      fetchBytes: async () => new Uint8Array([1]),
      sha256: async () => o.digest ?? HASH,
    },
    devices,
    video,
    targets: o.targets ?? createTargetIndex({ root: page.root, doc: page.doc, viewport: () => VP }),
    viewport: () => VP,
    bus: o.bus ?? { note: (via) => void log.push(`note:${via}`) },
    paint: {
      draw: (at, progress, reduced) => {
        if (o.drawFails === true) throw new Error('paint');
        state.draws.push({ at, progress, reduced });
      },
      clear: () => void (state.cleared += 1),
    },
    reducedMotion: () => state.reduced,
    onStatus: (s) => void statuses.push(s),
    ...(o.onRefused === undefined ? {} : { onRefused: o.onRefused }),
    ...(o.watch === undefined ? {} : { watchHidden: o.watch }),
    ...(o.pace === undefined ? {} : { pace: o.pace }),
  };
  return {
    h: createHeadPointer(deps),
    video,
    log,
    statuses,
    state,
    btn,
    frames(pose, n) {
      state.pose = pose;
      for (let i = 0; i < n; i++) {
        state.t += FRAME_MS;
        video.step(state.t);
      }
    },
  };
}

/** Starts and calibrates on a steady head. */
export async function tracking(o: Parameters<typeof rig>[0] = {}): Promise<Rig> {
  const r = rig({ enabled: true, ...o });
  expect(await r.h.start()).toEqual({ ok: true });
  r.frames(NEUTRAL, 31);
  return r;
}

