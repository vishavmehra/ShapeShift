// The head-pointer chunk: packages/core/dist/shapeshift-head.js, built by build.mjs, copied beside
// shapeshift.js by `npm run sites:build`, and loaded by the page only when the visitor turns the head
// pointer on (`await import('./shapeshift/shapeshift-head.js')`). It lives OUTSIDE packages/core/src on
// purpose: it holds the three things the engine may never do, `fetch(`, the MediaPipe library and a script
// element (S1, tools/check-core-surface.mjs), so none of them can enter shapeshift.js. Everything with a
// decision in it is in src/input/head; this file only supplies the browser's side of its injected parts.
//   - Files: the model and the WASM sit next to the chunk (`./models/...`, copied there by
//     tools/fetch-models.mjs), so they are on the page's own origin by construction; landmarker.ts checks that
//     again and checks the model's SHA-256, which build.mjs bakes in from tools/models.lock.json.
//   - Trusted Types: the pages' CSP has `require-trusted-types-for 'script'`. MediaPipe loads its WASM loader
//     by assigning a plain string to a script's `src`, which that CSP blocks. So the loader is added here,
//     through our own policy `ss-head` (same-origin URLs only), and MediaPipe is given a fileset with no loader
//     path, which makes it use the one that is already there. The policy name must be in the page's
//     `trusted-types` list, and `'wasm-unsafe-eval'` in its `script-src`, on head pages only.
// Proven in Chromium under that CSP on a fixture page (tests/head/head.pw.ts): the policy, `'wasm-unsafe-eval'`,
// and MediaPipe 1.5.0 reading `ModuleFactory` from the preloaded loader when `wasmLoaderPath` is empty.
// VERIFY IN BROWSER: that last one is an internal of the library, so re-check on every upgrade of
// @mediapipe/tasks-vision. MediaPipe also posts usage metrics to odml.pa.googleapis.com when a task closes and
// has no switch for it: the page's `connect-src 'self'` must stay as it is on head pages (it is what stops it).
import * as mediapipe from '@mediapipe/tasks-vision';
import { HEAD_CPU_BUDGET_PERCENT, HEAD_CPU_WINDOW_MS, HEAD_FPS_LOW, HEAD_FPS_TARGET } from '../src/config/thresholds';
import { createFpsGovernor } from '../src/input/head/fps-governor';
import type { IntentBus } from '../src/input/intent-bus';
import type { HeadAssets, VisionModule } from '../src/input/head/landmarker';
import { sameOrigin } from '../src/input/head/landmarker';
import { createHeadPointer, type HeadPointer } from '../src/input/head/loop';
import { browserPaintDoc, createPainter } from '../src/input/head/ring';
import { createTargetIndex } from '../src/input/head/targets';
import type { HeadStatus } from '../src/input/head/types';

export { HEAD_KEY, STATUS_KEY } from '../src/input/head/copy';
export type { HeadPointer } from '../src/input/head/loop';
export type { HeadStatus } from '../src/input/head/types';

/** Filled in by build.mjs from tools/models.lock.json. */
declare const __HEAD_BUILD__: { readonly modelSha256: string; readonly downloadBytes: number };

/** What the visitor downloads once, for the consent line (`input.head.download`). The raw size: the true transfer is smaller. */
export const HEAD_DOWNLOAD_BYTES: number = __HEAD_BUILD__.downloadBytes;
/** The same in whole megabytes (1 MB = 10^6 bytes): the number for the `size` param of `input.head.download`, which reads 'about ⟦N1⟧ MB'. */
export const HEAD_DOWNLOAD_MB: number = Math.max(1, Math.round(HEAD_DOWNLOAD_BYTES / 1_000_000));

export interface HeadOptions {
  /** The feature flag. False: `start()` does nothing and no camera is asked for. */
  readonly enabled: boolean;
  /** The page's intent bus. Only `note('head')` is used, before a press. */
  readonly bus: Pick<IntentBus, 'note'>;
  /** Called on every change of status, never with a position. Show text from copy keys (STATUS_KEY). */
  readonly onStatus: (status: HeadStatus) => void;
  /** The model failed its hash check (models.md section 6). Called with nothing about the file. */
  readonly onRefused?: () => void;
  /** The visitor's gain (an ability setting). */
  readonly gain?: number;
  /** A CSS selector for controls that must never be a dwell target, for example one that starts a write. */
  readonly block?: string;
}

// Trusted Types, as far as this file needs them (the DOM lib of every browser we test is not the same).
interface TrustedPolicy {
  createScriptURL(url: string): string;
}
interface TrustedFactory {
  createPolicy(name: string, rules: { createScriptURL: (url: string) => string }): TrustedPolicy;
}

const ownOrigin = (url: string): string => {
  if (!sameOrigin(url, location.origin)) throw new TypeError('The head pointer loads scripts from its own origin only.');
  return url;
};
let policy: TrustedPolicy | undefined; // a page may create a policy name once

/** A URL for a script element's `src` that the page's Trusted Types rules accept; the plain string when the page has no such rules. */
function scriptUrl(url: string): string {
  ownOrigin(url);
  const factory = (globalThis as { trustedTypes?: TrustedFactory }).trustedTypes;
  if (factory === undefined) return url;
  policy ??= factory.createPolicy('ss-head', { createScriptURL: ownOrigin });
  // A TrustedScriptURL goes where the DOM types say string; the browser reads it as what it is.
  return policy.createScriptURL(url);
}

function addScript(url: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = scriptUrl(url);
    script.addEventListener('load', () => (script.remove(), resolve()), { once: true });
    script.addEventListener('error', () => (script.remove(), reject(new Error('The head pointer script did not load.'))), { once: true });
    document.head.append(script);
  });
}

const vision: VisionModule = {
  FilesetResolver: {
    async forVisionTasks(wasmBase) {
      const fileset = await mediapipe.FilesetResolver.forVisionTasks(wasmBase);
      await addScript(fileset.wasmLoaderPath);
      return { ...fileset, wasmLoaderPath: '' };
    },
  },
  FaceLandmarker: mediapipe.FaceLandmarker,
};

const here = (path: string): string => new URL(path, import.meta.url).href;

async function fetchBytes(url: string): Promise<Uint8Array> {
  const res = await fetch(url, { credentials: 'omit', cache: 'force-cache' });
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

/** The head pointer for this page. Nothing is loaded or asked for until `start()` is called on it. */
export function createHead(o: HeadOptions): HeadPointer {
  const assets: HeadAssets = { wasmBase: here('./models/wasm'), modelUrl: here('./models/face_landmarker.task'), modelSha256: __HEAD_BUILD__.modelSha256 };
  const viewport = (): { w: number; h: number } => ({ w: window.innerWidth, h: window.innerHeight });
  return createHeadPointer({
    enabled: o.enabled,
    assets,
    landmarker: { origin: location.origin, loadVision: async () => vision, fetchBytes },
    devices: navigator.mediaDevices,
    video: document.createElement('video'),
    targets: createTargetIndex({ root: document, doc: document, viewport, ...(o.block === undefined ? {} : { block: o.block }) }),
    viewport,
    bus: o.bus,
    paint: createPainter(browserPaintDoc(document)),
    reducedMotion: () => window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    onStatus: o.onStatus,
    // Above its CPU budget the loop drops from HEAD_FPS_TARGET to HEAD_FPS_LOW and stays there until it is stopped, paused or resumed (performance.md 6.2, T-501).
    // VERIFY IN BROWSER: two performance.now() calls per frame cost nothing next to the landmarker, and the drop keeps PF-08 (tests/head/head-cpu.pw.ts) under its budget.
    pace: { governor: createFpsGovernor({ fullFps: HEAD_FPS_TARGET, lowFps: HEAD_FPS_LOW, budget: HEAD_CPU_BUDGET_PERCENT / 100, windowMs: HEAD_CPU_WINDOW_MS }), clock: () => performance.now() },
    ...(o.onRefused === undefined ? {} : { onRefused: o.onRefused }),
    ...(o.gain === undefined ? {} : { gain: o.gain }),
    watchHidden: (cb) => {
      const onChange = (): void => cb(document.hidden);
      document.addEventListener('visibilitychange', onChange);
      return () => document.removeEventListener('visibilitychange', onChange);
    },
  });
}
