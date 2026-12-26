// Persona Leah's proof page (design-doc 29): the head pointer is how she points, and a booking ends in the runtime's dialog.
// Real: the catalog, the intent bus and tap path, the dialog presenter standing in for the runtime's confirmation, the head
// pointer's loop (targets read from the live page, magnet, dwell, press by click) and its opt-in control, and the voice
// controller with its control and the dialog's Talk. Stand-ins: the camera and the face model (a pose the spec sets, frames the
// spec steps on a virtual clock) and the speech recogniser (a hook). Nothing here is a copy of product logic.
import { registerCatalog } from '../../../packages/core/src/catalog/register';
import type { SsDialogPresenter } from '../../../packages/core/src/catalog/ss-dialog-presenter';
import { ANNOUNCE_MIN_GAP_MS } from '../../../packages/core/src/config/thresholds';
import { createHeadController, type HeadChunk } from '../../../packages/core/src/input/controls/head-controller';
import { defineSsHeadControl, type SsHeadControl } from '../../../packages/core/src/input/controls/ss-head-control';
import { defineSsVoiceControl, type SsVoiceControl } from '../../../packages/core/src/input/controls/ss-voice-control';
import { HEAD_GAIN, HEAD_POSE_HALF_RANGE } from '../../../packages/core/src/input/head/config';
import type { FaceLandmarkerLike, VisionModule } from '../../../packages/core/src/input/head/landmarker';
import { createHeadPointer, type HeadVideo } from '../../../packages/core/src/input/head/loop';
import type { Pose } from '../../../packages/core/src/input/head/pose';
import { browserPaintDoc, createPainter } from '../../../packages/core/src/input/head/ring';
import { createTargetIndex } from '../../../packages/core/src/input/head/targets';
import { domTargets } from '../../../packages/core/src/input/dom-targets';
import { createIntentBus } from '../../../packages/core/src/input/intent-bus';
import { readCandidates } from '../../../packages/core/src/input/voice/candidates';
import { watchDialog } from '../../../packages/core/src/input/voice/dialog-watch';
import type { Heard, Recognizer } from '../../../packages/core/src/input/voice/recognizer';
import { createVoiceController } from '../../../packages/core/src/input/voice/voice-controller';
import { listenForTaps } from '../../../packages/core/src/shell/intents';
import { copy } from '../../../packages/core/test/input/controls/copy-fixture';
import { mesh, poseAt } from '../../../packages/core/test/input/head/fixtures';

export interface Hooks {
  /** Turns the head toward the middle of the control with this name (plus an offset in px; null: the neutral pose) and steps camera frames for `ms`. */
  look(name: string | null, ms: number, offset?: { x: number; y: number }): void;
  /** The fake recogniser heard these words as one finished utterance. */
  hear(text: string): void;
  /** What the "runtime" did: bookings confirmed, each dialog decision, each tap with how it came. */
  runtime(): { booked: number; decisions: string[]; taps: string[] };
  dialogOpen(): boolean;
}
declare global {
  interface Window {
    ssLeah: Hooks;
  }
}

registerCatalog({ announceMinGapMs: ANNOUNCE_MIN_GAP_MS });
defineSsHeadControl();
defineSsVoiceControl();

const byId = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (el === null) throw new Error(`no element #${id}`);
  return el as T;
};
const root = byId('ss-root');
const presenter = byId<SsDialogPresenter>('presenter');
const headControl = byId<SsHeadControl>('head');
const voice = byId<SsVoiceControl>('voice');

// The "runtime": a Book press asks for confirmation through the real dialog; only an accept books.
const seen = { booked: 0, decisions: [] as string[], taps: [] as string[] };
const bus = createIntentBus({
  targets: domTargets(root),
  sink: async (tap) => {
    seen.taps.push(`${tap.action}${tap.via === undefined ? '' : `:${tap.via}`}`);
    if (tap.action !== '$flow.next') return true;
    const decision = await presenter.present({ heading: 'Book this room?', paragraphs: ['Garden room, two nights.'], declineLabel: 'No, go back', acceptLabel: 'Yes, book it' });
    seen.decisions.push(decision);
    if (decision === 'accept') seen.booked += 1;
    return decision === 'accept';
  },
});
listenForTaps(root, (tap) => void bus.submit(tap));

// The camera and the face model: a video that gives a frame when the spec says so, and a face whose pose the spec sets.
const FRAME_MS = 34;
const K = HEAD_GAIN / HEAD_POSE_HALF_RANGE;
const HASH = 'c'.repeat(64);
const clock = { t: 1000, pose: { x: 0, y: 0 } as Pose };
let pending: ((now: number) => void) | undefined;
const video: HeadVideo = {
  srcObject: null,
  muted: false,
  playsInline: false,
  play: () => Promise.resolve(),
  pause: () => undefined,
  requestVideoFrameCallback: (cb) => ((pending = cb), 1),
  cancelVideoFrameCallback: () => void (pending = undefined),
};
const model: FaceLandmarkerLike = { detectForVideo: () => ({ faceLandmarks: [mesh(clock.pose)] }), close: () => undefined };
const vision: VisionModule = { FilesetResolver: { forVisionTasks: async () => ({}) }, FaceLandmarker: { createFromOptions: async () => model } };
const viewport = (): { w: number; h: number } => ({ w: window.innerWidth, h: window.innerHeight });

const chunk: HeadChunk = {
  HEAD_DOWNLOAD_MB: 4,
  createHead: (o) =>
    createHeadPointer({
      enabled: o.enabled,
      assets: { wasmBase: '/m/wasm', modelUrl: '/m/face.task', modelSha256: HASH },
      landmarker: { origin: location.origin, loadVision: async () => vision, fetchBytes: async () => new Uint8Array([1]), sha256: async () => HASH },
      devices: { getUserMedia: async () => ({ getTracks: () => [{ stop: () => undefined }] }) },
      video,
      targets: createTargetIndex({ root: document, doc: document, viewport, ...(o.block === undefined ? {} : { block: o.block }) }),
      viewport,
      bus: o.bus,
      paint: createPainter(browserPaintDoc(document)),
      reducedMotion: () => false,
      onStatus: o.onStatus,
    }),
};
headControl.copy = copy;
headControl.controller = createHeadController({ load: async () => chunk, bus, onChange: headControl.update });

// The speech recogniser: a stand-in for the browser's (no microphone, no model).
let onResult: (h: Heard) => void = () => undefined;
const fake: Recognizer = {
  availability: () => Promise.resolve('available'),
  install: () => Promise.resolve(true),
  start: () => undefined,
  finish: () => undefined,
  stop: () => undefined,
  onResult: (h) => void (onResult = h),
  onError: () => undefined,
  onEnd: () => undefined,
};
voice.copy = copy;
voice.load = async () =>
  createVoiceController({
    recognizers: [fake],
    copy,
    bus,
    // Pressing Book leads to the dialog, an irreversible step; nothing else on this page does.
    screen: () => readCandidates(root, (el) => (el.getAttribute('data-ss-action') === 'next' ? 'irreversible' : undefined)),
    watchDialog: (onView) => watchDialog(document, onView),
  });

const centreOfControl = (name: string): { x: number; y: number } => {
  const scope = document.querySelector('dialog[open]') ?? document; // while a dialog is open the page behind it is inert: the control is the dialog's
  const el = [...scope.querySelectorAll('button')].find((b) => (b.textContent ?? '').trim() === name);
  if (el === undefined) throw new Error(`no control named ${name}`);
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
};

window.ssLeah = {
  look(name, ms, offset = { x: 0, y: 0 }) {
    const at = name === null ? undefined : centreOfControl(name);
    clock.pose = at === undefined ? { x: 0, y: 0 } : poseAt({ x: at.x + offset.x, y: at.y + offset.y }, K, viewport());
    for (let spent = 0; spent < ms; spent += FRAME_MS) {
      clock.t += FRAME_MS;
      const cb = pending;
      pending = undefined;
      cb?.(clock.t);
    }
  },
  hear: (transcript) => onResult({ transcript, confidence: 1, alternatives: [] }),
  runtime: () => ({ booked: seen.booked, decisions: [...seen.decisions], taps: [...seen.taps] }),
  dialogOpen: () => presenter.isOpen,
};
