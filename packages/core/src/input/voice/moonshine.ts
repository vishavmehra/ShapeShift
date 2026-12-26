// Voice for browsers with no on-device recognizer of their own (Safari, Firefox): Moonshine, a small
// English speech model that runs in this page with onnxruntime-web. It implements `Recognizer`, so it
// joins the session's `recognizers` list after the browser one. Privacy, in order of strength:
//   - the audio is turned into words in this page and goes nowhere else: no network call carries it,
//     it is not stored, and the buffers are dropped as soon as the words exist (R6).
//   - the only network traffic is a same-origin GET of the three pinned files, and only when the
//     visitor asks (`install()`, or Talk). A file that fails its size or SHA-256 check is never used:
//     voice reports "unavailable" for good in this page.
//   - the microphone is open only from `start()` to `finish()` / `stop()` or the length cap, and every
//     track is stopped when it closes.
// Nothing loads at construction and `availability()` loads nothing: it answers from what it already knows.
import { concat, resample, rms } from './audio';
import { micError, type MicSession } from './mic';
import { readManifest, type MoonshineManifest } from './moonshine-manifest';
import { loadMoonshine, type LoadResult, type ModelDeps, type MoonshineModel } from './moonshine-model';
import type { Availability, Heard, Recognizer, VoiceError } from './recognizer';

/** Numbers from thresholds.ts (the VOICE_* rows), passed in so none sits in this file (R9). */
export interface MoonshineLimits {
  /** The longest a press of Talk records, in ms; the recording ends there by itself. */
  readonly maxUtteranceMs: number;
  /** Shorter than this is a click, not speech: "no speech", no model run. */
  readonly minUtteranceMs: number;
  /** Words cannot come faster than this per second of audio; it caps the decode. */
  readonly maxTokensPerSec: number;
  /** Quieter than this (root mean square, 0 to 1) is silence: "no speech", no model run. */
  readonly silenceRms: number;
}

export interface MoonshineConfig {
  /** The pinned manifest, as the page config carries it (see moonshine-manifest.ts). */
  readonly manifest: unknown;
  /** The page's origin (`location.origin`). Every file must be on it. */
  readonly origin: string;
  readonly limits: MoonshineLimits;
}

/** Load the model somewhere else (a Worker): same contract as `loadMoonshine`, and `onProgress` hears the download. */
export type RemoteLoad = (manifest: MoonshineManifest, onProgress: (done: number, total: number) => void) => Promise<LoadResult>;

interface Capture {
  /** Open the microphone (mic.ts `openMicrophone` with the real browser objects). Rejects with the browser's error. */
  readonly openMic: () => Promise<MicSession>;
  /** The browser can capture audio and run WebAssembly at all (checked once, by the glue). */
  readonly supported: boolean;
  /**
   * A file did not match its pin (size or SHA-256): voice is off for good in this page. Called once, with nothing about the
   * file (models.md section 6 logs the tier only). The shell turns it into the `ss.fallback` note (shell/ext/refused.ts).
   */
  readonly onRefused?: () => void;
}
/** The model loads in this thread, through the injected `loadOrt` and `fetchBytes` (tests, and any page without a Worker). */
export interface LocalMoonshineDeps extends ModelDeps, Capture {}
/** The model loads somewhere else (a Worker), behind `load`. */
export interface RemoteMoonshineDeps extends Capture {
  readonly load: RemoteLoad;
}
export type MoonshineDeps = LocalMoonshineDeps | RemoteMoonshineDeps;

interface Run {
  readonly chunks: Float32Array[];
  total: number;
  mic: MicSession | undefined;
  rate: number;
  /** Talk was released before the microphone finished opening. */
  finishing: boolean;
}

export function createMoonshineRecognizer(config: MoonshineConfig, deps: MoonshineDeps): Recognizer {
  const manifest: MoonshineManifest | undefined = readManifest(config.manifest, config.origin);
  const { limits } = config;
  let resultHandler: (heard: Heard) => void = () => undefined;
  let errorHandler: (error: VoiceError) => void = () => undefined;
  let endHandler: () => void = () => undefined;
  let progressHandler: (done: number, total: number) => void = () => undefined;
  const report = (done: number, total: number): void => progressHandler(done, total);

  let broken = manifest === undefined || !deps.supported; // sticky: bad config, bad hash or no capability
  let model: MoonshineModel | undefined;
  let loading: Promise<LoadResult> | undefined;
  let generation = 0; // bumped by unload(), so a load that finishes afterwards is thrown away
  let current: Run | undefined; // the one utterance in progress; replaced or cleared by stop()

  /** Tell the page once that a file failed its pin; an observer that throws changes nothing here. */
  function refused(): void {
    try {
      deps.onRefused?.();
    } catch {
      /* dropped */
    }
  }

  function ensureLoaded(): Promise<LoadResult> {
    if (manifest === undefined || broken) return Promise.resolve({ ok: false, reason: 'unavailable' });
    if (loading !== undefined) return loading;
    const mine = generation;
    const loading0 = 'load' in deps ? deps.load(manifest, report) : loadMoonshine(manifest, { ...deps, onProgress: (done, total) => (deps.onProgress?.(done, total), report(done, total)) });
    const started: Promise<LoadResult> = loading0.then(
      (r) => {
        if (mine !== generation) {
          if (r.ok) r.model.unload();
          return { ok: false, reason: 'unavailable' } as const;
        }
        if (r.ok) model = r.model;
        else if (r.reason === 'model-integrity') {
          broken = true; // never run unverified weights, never ask again
          refused();
        } else loading = undefined; // a failed fetch may be tried again at the next install or Talk
        return r;
      },
      () => {
        if (mine === generation) loading = undefined;
        return { ok: false, reason: 'unavailable' } as const;
      },
    );
    loading = started;
    return started;
  }

  function fail(run: Run, error: VoiceError): void {
    if (current !== run) return;
    current = undefined;
    errorHandler(error);
  }

  async function transcribe(run: Run, loaded: Promise<LoadResult>): Promise<void> {
    if (manifest === undefined) return;
    // Never more than the cap goes to the model, whatever the last buffer overshot by.
    const heard = resample(concat(run.chunks), run.rate, manifest.sampleRate);
    const audio = heard.subarray(0, Math.floor((limits.maxUtteranceMs / 1000) * manifest.sampleRate));
    run.chunks.length = 0; // the raw audio is no longer needed
    if (audio.length < (limits.minUtteranceMs / 1000) * manifest.sampleRate || rms(audio) < limits.silenceRms) return fail(run, 'no-speech');
    const result = await loaded;
    if (current !== run) return; // stopped, or a new Talk, while the files were loading
    if (!result.ok) return fail(run, 'unavailable');
    const maxTokens = Math.max(1, Math.ceil((audio.length / manifest.sampleRate) * limits.maxTokensPerSec));
    let text: string;
    try {
      text = await result.model.transcribe(audio, maxTokens);
    } catch {
      return fail(run, 'failed');
    }
    if (current !== run) return; // a late result is dropped
    current = undefined;
    // Moonshine reports no confidence. 0 means "not reported" and fails closed if a floor is ever added (§5.7).
    resultHandler({ transcript: text, confidence: 0, alternatives: [] });
    endHandler();
  }

  function finish(): void {
    const run = current;
    if (run === undefined) return;
    if (run.mic === undefined) {
      run.finishing = true; // still opening: finish the moment it has opened
      return;
    }
    const mic = run.mic;
    run.mic = undefined;
    mic.close(); // the microphone is released before any thinking starts
    void transcribe(run, ensureLoaded());
  }

  function stop(): void {
    const run = current;
    current = undefined;
    run?.mic?.close();
    if (run !== undefined) run.chunks.length = 0;
  }

  function start(): void {
    stop();
    if (broken || manifest === undefined) {
      errorHandler('unavailable');
      return;
    }
    const run: Run = { chunks: [], total: 0, mic: undefined, rate: 0, finishing: false };
    current = run;
    void ensureLoaded(); // the files can arrive while the visitor is speaking; failure shows at finish
    let opening: Promise<MicSession>;
    try {
      opening = deps.openMic();
    } catch (e) {
      fail(run, micError(e));
      return;
    }
    opening.then(
      (mic) => {
        if (current !== run) {
          mic.close(); // stopped while the browser was still asking: release at once
          return;
        }
        run.mic = mic;
        run.rate = mic.sampleRate;
        const cap = Math.floor((limits.maxUtteranceMs / 1000) * mic.sampleRate);
        mic.onSamples((chunk) => {
          if (current !== run || run.mic === undefined) return;
          run.chunks.push(chunk);
          run.total += chunk.length;
          if (run.total >= cap) finish(); // the length cap ends the recording by itself
        });
        if (run.finishing) finish();
      },
      (e: unknown) => fail(run, micError(e)),
    );
  }

  const installBytes =
    manifest === undefined ? undefined : manifest.files.encoder.bytes + manifest.files.decoder.bytes + manifest.files.tokenizer.bytes + (manifest.runtime?.wasm.bytes ?? 0);
  return {
    ...(installBytes === undefined ? {} : { installBytes }),
    availability() {
      if (broken) return Promise.resolve<Availability>('unavailable');
      if (model !== undefined) return Promise.resolve<Availability>('available');
      return Promise.resolve<Availability>(loading !== undefined ? 'downloading' : 'downloadable');
    },
    async install() {
      return (await ensureLoaded()).ok;
    },
    start,
    finish,
    stop,
    unload() {
      stop();
      generation += 1;
      model?.unload();
      model = undefined;
      loading = undefined;
    },
    onResult(handler) {
      resultHandler = handler;
    },
    onError(handler) {
      errorHandler = handler;
    },
    onEnd(handler) {
      endHandler = handler;
    },
    onProgress(handler) {
      progressHandler = handler;
    },
  };
}
