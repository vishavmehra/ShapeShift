// The fixture page's hooks: the real head-pointer modules, called from the specs through page.evaluate.
// Nothing here is a copy of their logic; it only wires them to the page and reports what they did.
import { openCamera, type CameraResult } from '../../../packages/core/src/input/head/camera';
import { browserPaintDoc, createPainter, type PaintDoc, type Painter } from '../../../packages/core/src/input/head/ring';
import { createTargetIndex, type TargetIndex } from '../../../packages/core/src/input/head/targets';

export interface Hooks {
  /** Opens the fake camera on a detached muted video and waits for `n` frame callbacks. */
  cameraFrames(n: number): Promise<{ connected: boolean; nows: number[]; tracks: string[] }>;
  /** stop() the camera; the state of every track afterwards. Safe to call twice. */
  cameraStop(): { tracks: string[]; srcObjectCleared: boolean };
  /** Every target the real index reads now, named by element id, with its enabled and visible flags. */
  describeTargets(): Array<{ id: string; enabled: boolean; visible: boolean }>;
  /** What `document.elementFromPoint` returns at the middle of an element, by id. */
  hitAt(id: string): string | null;
  openDialog(): void;
  closeDialog(): void;
  /** The middle of an element, in CSS pixels. */
  centreOf(id: string): { x: number; y: number };
  /** A painter whose overlay goes where the real one does ('dialog': the open dialog, else body) or always in body ('body'). */
  newPainter(mode: 'dialog' | 'body'): void;
  draw(at: { x: number; y: number }, progress: number): void;
  clearPainter(): void;
  /** The tag or id of the parent of each overlay element. */
  overlayParents(): string[];
  /** Imports the real chunk (/shapeshift/shapeshift-head.js) and makes a head pointer from it; records the camera and CSP events. */
  loadHead(enabled: boolean): Promise<void>;
  startHead(): Promise<unknown>;
  stopHead(): void;
  report(): { statuses: string[]; violations: string[]; getUserMediaCalls: number; tracks: string[] };
}

interface HeadChunk {
  createHead(o: { enabled: boolean; bus: { note(via: string): void }; onStatus(status: string): void }): { start(): Promise<unknown>; stop(): void };
}

declare global {
  interface Window {
    ssHead: Hooks;
  }
}

const byId = (id: string): HTMLElement => {
  const el = document.getElementById(id);
  if (el === null) throw new Error(`no element #${id}`);
  return el;
};
const label = (el: Element | null): string | null => (el === null ? null : el.id !== '' ? `#${el.id}` : el.tagName.toLowerCase());

const index: TargetIndex = createTargetIndex({
  root: document,
  doc: document,
  viewport: () => ({ w: window.innerWidth, h: window.innerHeight }),
});
const bodyDoc: PaintDoc<HTMLDivElement> = { createElement: () => document.createElement('div'), host: () => document.body };

let camera: { result: Extract<CameraResult, { ok: true }>; video: HTMLVideoElement; tracks: MediaStreamTrack[] } | undefined;
let painter: Painter | undefined;
let head: ReturnType<HeadChunk['createHead']> | undefined;
const seen = { statuses: [] as string[], violations: [] as string[], calls: 0, streams: [] as MediaStream[] };

window.ssHead = {
  async cameraFrames(n) {
    const result = await openCamera(navigator.mediaDevices);
    if (!result.ok) throw new Error(`camera: ${result.reason}`);
    const stream = result.stream as unknown as MediaStream; // openCamera returns the real stream, typed by what it needs
    const video = document.createElement('video'); // never added to the page
    video.srcObject = stream;
    video.muted = true;
    video.playsInline = true;
    await video.play();
    const nows: number[] = [];
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`only ${nows.length} frame callbacks in 8 s`)), 8000);
      const tick = (now: number): void => {
        nows.push(now);
        if (nows.length < n) {
          video.requestVideoFrameCallback(tick);
          return;
        }
        clearTimeout(timer);
        resolve();
      };
      video.requestVideoFrameCallback(tick);
    });
    camera = { result, video, tracks: stream.getTracks() };
    return { connected: video.isConnected, nows, tracks: camera.tracks.map((t) => t.readyState) };
  },
  cameraStop() {
    if (camera === undefined) throw new Error('no camera');
    camera.result.stop();
    camera.result.stop();
    camera.video.srcObject = null;
    return { tracks: camera.tracks.map((t) => t.readyState), srcObjectCleared: camera.video.srcObject === null };
  },
  describeTargets() {
    const buttons = [...document.querySelectorAll('button')];
    return index.collect().map((t) => {
      const el = buttons.find((b) => {
        const r = b.getBoundingClientRect();
        return r.left === t.rect.x && r.top === t.rect.y && r.width === t.rect.w && r.height === t.rect.h;
      });
      return { id: el?.id ?? '?', enabled: t.enabled, visible: t.visible };
    });
  },
  hitAt(id) {
    const r = byId(id).getBoundingClientRect();
    return label(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
  },
  openDialog: () => (byId('dlg') as HTMLDialogElement).showModal(),
  closeDialog: () => (byId('dlg') as HTMLDialogElement).close(),
  centreOf(id) {
    const r = byId(id).getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  },
  newPainter(mode) {
    painter?.clear();
    painter = createPainter(mode === 'dialog' ? browserPaintDoc(document) : bodyDoc);
  },
  draw(at, progress) {
    painter?.draw(at, progress, false);
  },
  clearPainter() {
    painter?.clear();
  },
  async loadHead(enabled) {
    const ask = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      seen.calls += 1;
      const stream = await ask(constraints);
      seen.streams.push(stream);
      return stream;
    };
    document.addEventListener('securitypolicyviolation', (e) => seen.violations.push(`${e.violatedDirective} ${e.blockedURI}`));
    const url = '/shapeshift/shapeshift-head.js'; // a variable, so the bundler leaves it alone
    const chunk = (await import(url)) as HeadChunk;
    head = chunk.createHead({ enabled, bus: { note: () => undefined }, onStatus: (s) => seen.statuses.push(s) });
  },
  startHead() {
    if (head === undefined) throw new Error('loadHead first');
    return head.start();
  },
  stopHead() {
    head?.stop();
  },
  report() {
    return { statuses: seen.statuses, violations: seen.violations, getUserMediaCalls: seen.calls, tracks: seen.streams.flatMap((st) => st.getTracks().map((t) => t.readyState)) };
  },
  overlayParents() {
    return [...document.querySelectorAll('[data-ss-head]')].map((el) => label(el.parentElement) ?? '?');
  },
};
