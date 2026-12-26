// The voice chunk: packages/core/dist/shapeshift-voice.js, built by build.mjs, copied beside shapeshift.js by
// `npm run sites:build`, and loaded by the page only when the visitor turns voice on
// (`await import('./shapeshift/shapeshift-voice.js')`, inside the `load` of <ss-voice-control>). It lives OUTSIDE
// packages/core/src on purpose, like head-entry: it makes a Worker and builds the browser's microphone and speech
// objects, which the engine bundle may never do (S1, tools/check-core-surface.mjs). Everything with a decision in it is
// in src/input/voice; this file only supplies the browser's side of its injected parts.
//   - Recognizers, in order of preference: the browser's own on-device Web Speech (voice only runs where it can promise
//     `processLocally`, see web-speech.ts), then Moonshine in a Worker (shapeshift-voice-worker.js, next to this file).
//   - Files: the model and the ONNX runtime sit next to the chunk (`./models/...`, copied there by tools/fetch-models.mjs),
//     so they are on the page's own origin by construction; the worker checks every hash (build.mjs bakes them in from
//     tools/models.lock.json, so the chunk and the files cannot disagree).
//   - Trusted Types: the pages' CSP has `require-trusted-types-for 'script'`, so `new Worker(url)` needs a TrustedScriptURL.
//     It is made by our policy `ss-voice` (same-origin URLs only), whose name must be in the page's `trusted-types` list.
// VERIFY IN BROWSER: a module Worker started from a TrustedScriptURL under that CSP (tests/voice/voice-chunk.pw.ts proves it
// in Chromium; Firefox and Safari are unproven), `AudioContext` with the `webkit` name on older Safari.
import type { CopyLookup } from '../src/input/controls/control-view';
import type { VoicePort } from '../src/input/controls/voice-view';
import { VOICE_CAPTURE_FRAMES, VOICE_MAX_TOKENS_PER_SEC, VOICE_MAX_UTTERANCE_MS, VOICE_MIN_UTTERANCE_MS, VOICE_SILENCE_RMS } from '../src/config/thresholds';
import type { IntentBus } from '../src/input/intent-bus';
import { readCandidates, type CommitOf } from '../src/input/voice/candidates';
import { watchDialog } from '../src/input/voice/dialog-watch';
import { openMicrophone, type AudioContextLike } from '../src/input/voice/mic';
import { createMoonshineRecognizer } from '../src/input/voice/moonshine';
import { sameOrigin } from '../src/input/voice/moonshine-manifest';
import type { Recognizer } from '../src/input/voice/recognizer';
import { createVoiceController } from '../src/input/voice/voice-controller';
import { createWebSpeechRecognizer, P0_LANG, webSpeechCtor } from '../src/input/voice/web-speech';
import { createWorkerLoad, type WorkerLike } from '../src/input/voice/worker-model';

interface PinnedFile {
  readonly path: string;
  readonly sha256: string;
  readonly bytes: number;
}
/** Filled in by build.mjs from tools/models.lock.json: paths are relative to this chunk. */
declare const __VOICE_BUILD__: {
  readonly model: string;
  readonly tokens: { readonly sos: number; readonly eos: number };
  readonly decoder: { readonly heads: number; readonly headDim: number };
  readonly sampleRate: number;
  readonly files: { readonly encoder: PinnedFile; readonly decoder: PinnedFile; readonly tokenizer: PinnedFile };
  readonly runtime: { readonly glue: string; readonly wasm: PinnedFile };
};

export interface VoiceOptions {
  /** The element the screen renders into (`#ss-root`): the controls voice can press are read from it. */
  readonly root: HTMLElement;
  readonly bus: Pick<IntentBus, 'emit'>;
  /** The shell's resolved copy lookup. */
  readonly copy: CopyLookup;
  /** What a press of one control leads to (`write` or `irreversible`), from the flow graph; see candidates.ts. */
  readonly commitOf: CommitOf;
  /** True while our own speech is playing, so an echo counts for nothing. */
  readonly speaking?: () => boolean;
  /** A model file failed its hash check: voice is off for good in this page. Called once, with nothing about the file (models.md section 6). */
  readonly onRefused?: () => void;
  /** Tests only: use these instead of the browser's recognizer and Moonshine (no microphone, no model). */
  readonly recognizers?: readonly Recognizer[];
}

// Trusted Types, as far as this file needs them (the DOM lib of every browser we test is not the same).
interface TrustedPolicy {
  createScriptURL(url: string): string;
}
interface TrustedFactory {
  createPolicy(name: string, rules: { createScriptURL: (url: string) => string }): TrustedPolicy;
}
const ownOrigin = (url: string): string => {
  if (!sameOrigin(url, location.origin)) throw new TypeError('Voice loads its worker from its own origin only.');
  return url;
};
let policy: TrustedPolicy | undefined; // a page may create a policy name once

/** A URL for `new Worker` that the page's Trusted Types rules accept; the plain string when the page has no such rules. */
function workerUrl(url: string): string {
  ownOrigin(url);
  const factory = (globalThis as { trustedTypes?: TrustedFactory }).trustedTypes;
  if (factory === undefined) return url;
  policy ??= factory.createPolicy('ss-voice', { createScriptURL: ownOrigin });
  return policy.createScriptURL(url);
}

const here = (path: string): string => new URL(path, import.meta.url).href;
const AudioCtor = (): (new () => AudioContextLike) | undefined => {
  const scope = globalThis as { AudioContext?: new () => AudioContextLike; webkitAudioContext?: new () => AudioContextLike };
  return scope.AudioContext ?? scope.webkitAudioContext;
};

function moonshine(onRefused: (() => void) | undefined): Recognizer {
  const b = __VOICE_BUILD__;
  const pinned = (f: PinnedFile) => ({ url: here(f.path), sha256: f.sha256, bytes: f.bytes });
  const manifest = {
    v: 1,
    model: b.model,
    files: { encoder: pinned(b.files.encoder), decoder: pinned(b.files.decoder), tokenizer: pinned(b.files.tokenizer) },
    tokens: b.tokens,
    decoder: b.decoder,
    sampleRate: b.sampleRate,
    runtime: { glue: here(b.runtime.glue), wasm: pinned(b.runtime.wasm) },
  };
  const Audio = AudioCtor();
  const devices = navigator.mediaDevices;
  const make = (): WorkerLike => new Worker(workerUrl(here('./shapeshift-voice-worker.js')), { type: 'module', name: 'ss-voice' }) as unknown as WorkerLike;
  return createMoonshineRecognizer(
    {
      manifest,
      origin: location.origin,
      limits: {
        maxUtteranceMs: VOICE_MAX_UTTERANCE_MS,
        minUtteranceMs: VOICE_MIN_UTTERANCE_MS,
        maxTokensPerSec: VOICE_MAX_TOKENS_PER_SEC,
        silenceRms: VOICE_SILENCE_RMS,
      },
    },
    {
      supported: Audio !== undefined && typeof Worker === 'function' && typeof WebAssembly === 'object' && typeof devices?.getUserMedia === 'function',
      openMic: () => openMicrophone({ mediaDevices: devices as never, createContext: () => new (Audio as new () => AudioContextLike)() }, VOICE_CAPTURE_FRAMES),
      load: createWorkerLoad(make, location.origin),
      ...(onRefused === undefined ? {} : { onRefused }),
    },
  );
}

/** Voice for this page. Nothing is asked of the browser, fetched or opened until the visitor taps "Turn on voice". */
export function createVoice(o: VoiceOptions): VoicePort {
  const speech = webSpeechCtor(globalThis);
  // D-150c: only the best guess is read, so only one is asked for.
  const recognizers = o.recognizers ?? [...(speech === undefined ? [] : [createWebSpeechRecognizer(speech, { lang: P0_LANG, alternatives: 1 })]), moonshine(o.onRefused)];
  return createVoiceController({
    recognizers,
    copy: o.copy,
    bus: o.bus,
    screen: () => readCandidates(o.root, o.commitOf),
    watchDialog: (onView) => watchDialog(o.root.ownerDocument, onView),
    ...(o.speaking === undefined ? {} : { speaking: o.speaking }),
  });
}
