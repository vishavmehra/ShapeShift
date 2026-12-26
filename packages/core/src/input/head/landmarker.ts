// BROWSER ONLY. The Face Landmarker, loaded only when the visitor turns the head pointer on, from OUR
// origin only (CLAUDE.md §3 rule 4; models §5.2, §6). Order, as models §6 says: fetch, hash, compare,
// instantiate; a mismatch disables the feature (flow F-05 style, `model-integrity`).
//   - The engine itself never says `import(` or `fetch(` (the S1 guard, tools/check-core-surface.mjs, allows
//     neither in packages/core/src). The caller passes `loadVision` and `fetchBytes`; the real ones sit in
//     the lazy head chunk next to the vendored files (dependencies §3, "head.js"), not in the engine.
//   - The model bytes that were hashed are the bytes given to MediaPipe (`modelAssetBuffer`), so a file
//     cannot change between the check and the use.
//   - The WASM files are fetched by MediaPipe itself from `wasmBase`, which must be on our origin too.
//     They are not hashed by us.
// Frames go to the landmarker and nothing else; no landmark is kept past the call (R6).
// VERIFY IN BROWSER: every MediaPipe name below (FilesetResolver.forVisionTasks, FaceLandmarker.
// createFromOptions, baseOptions.modelAssetBuffer and .delegate, runningMode 'VIDEO', numFaces,
// detectForVideo(video, timestampMs) returning { faceLandmarks }, close()) against the installed
// @mediapipe/tasks-vision version. Checked against the 1.5.0 type declarations, and run in Chromium under the page
// CSP with `'wasm-unsafe-eval'` (tests/head/head.pw.ts: create, run on camera frames without an error, close; the fake
// camera has no face and the per-frame result is not asserted, so a result WITH a face is still unproven).
import type { Landmark } from './types';

/** Where the files are, from config: the same origin as the page, never a CDN. `modelSha256` is lower-case hex. */
export interface HeadAssets {
  readonly wasmBase: string;
  readonly modelUrl: string;
  readonly modelSha256: string;
}

export interface FaceLandmarkerLike {
  detectForVideo(video: unknown, timestampMs: number): { readonly faceLandmarks: ReadonlyArray<ReadonlyArray<Landmark>> };
  close(): void;
}

export interface VisionModule {
  readonly FilesetResolver: { forVisionTasks(wasmBase: string): Promise<unknown> };
  readonly FaceLandmarker: {
    createFromOptions(
      fileset: unknown,
      options: {
        readonly baseOptions: { readonly modelAssetBuffer: Uint8Array; readonly delegate: 'GPU' | 'CPU' };
        readonly runningMode: 'VIDEO';
        readonly numFaces: number;
      },
    ): Promise<FaceLandmarkerLike>;
  };
}

export interface LandmarkerDeps {
  /** `() => import('@mediapipe/tasks-vision')`, in the lazy chunk. */
  readonly loadVision: () => Promise<VisionModule>;
  /** GET the bytes of a same-origin file. */
  readonly fetchBytes: (url: string) => Promise<Uint8Array>;
  /** The page's origin (`location.origin`). */
  readonly origin: string;
  /** Lower-case hex SHA-256. Defaults to WebCrypto. */
  readonly sha256?: (bytes: Uint8Array) => Promise<string>;
}

export type LoadResult =
  | { readonly ok: true; readonly landmarker: HeadLandmarker }
  /** `bad-config`: the paths or hash are not usable (never fetched). `model-integrity`: the hash did not match. */
  | { readonly ok: false; readonly reason: 'bad-config' | 'model-integrity' | 'unavailable' };

export interface HeadLandmarker {
  /** The first face's mesh, or null when there is none. Timestamps are made strictly increasing. */
  detect(video: unknown, nowMs: number): readonly Landmark[] | null;
  close(): void;
}

const HEX64 = /^[0-9a-f]{64}$/;

/** True only for a URL that resolves to `origin`. A relative path does; `https://cdn.example/x` does not. */
export function sameOrigin(url: string, origin: string): boolean {
  try {
    return new URL(url, origin).origin === new URL(origin).origin;
  } catch {
    return false;
  }
}

async function webCryptoSha256(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', new Uint8Array(bytes)));
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function loadLandmarker(assets: HeadAssets, deps: LandmarkerDeps): Promise<LoadResult> {
  const sha256 = deps.sha256 ?? webCryptoSha256;
  // A blank path would resolve to the site root, so it is refused too, not just a path on another origin.
  const given = (url: string): boolean => url.trim() !== '' && sameOrigin(url, deps.origin);
  if (!HEX64.test(assets.modelSha256) || !given(assets.modelUrl) || !given(assets.wasmBase)) {
    return { ok: false, reason: 'bad-config' };
  }
  let bytes: Uint8Array;
  try {
    bytes = await deps.fetchBytes(assets.modelUrl);
    if ((await sha256(bytes)) !== assets.modelSha256) return { ok: false, reason: 'model-integrity' };
  } catch {
    return { ok: false, reason: 'unavailable' };
  }
  let vision: VisionModule;
  let fileset: unknown;
  try {
    vision = await deps.loadVision();
    fileset = await vision.FilesetResolver.forVisionTasks(assets.wasmBase);
  } catch {
    return { ok: false, reason: 'unavailable' };
  }
  let lm: FaceLandmarkerLike | undefined;
  for (const delegate of ['GPU', 'CPU'] as const) {
    try {
      lm = await vision.FaceLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetBuffer: bytes, delegate },
        runningMode: 'VIDEO',
        numFaces: 1,
      });
      break;
    } catch {
      // No GPU (or it refused): try the CPU once. A second failure is final.
    }
  }
  if (lm === undefined) return { ok: false, reason: 'unavailable' };
  const model = lm;
  let last = -1;
  return {
    ok: true,
    landmarker: {
      detect(video, nowMs) {
        if (!Number.isFinite(nowMs)) return null;
        last = Math.max(Math.floor(nowMs), last + 1); // MediaPipe wants each timestamp after the one before
        try {
          return model.detectForVideo(video, last).faceLandmarks[0] ?? null;
        } catch {
          return null; // one bad frame is a frame with no face
        }
      },
      close: () => model.close(),
    },
  };
}
