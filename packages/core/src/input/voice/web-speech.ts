// The browser's own recognizer, used ON THIS DEVICE ONLY. Chrome's default Web Speech sends the audio
// to a server; that mode does not exist in this file. Every call says `processLocally: true`, and if
// the browser cannot honour that we report "unavailable" and stop. No server fallback, ever.
//
// Why the checks below look fussy: a browser without the attribute lets `rec.processLocally = true`
// create a plain property that does nothing, and the audio would then go to the vendor. So the
// attribute must exist on the object BEFORE we set it, and must read back true after.
//
// Only the browser's API is touched here: no fetch, no WebSocket, no storage, no logging, no timers.
import type { Alternative, Availability, Heard, Recognizer, VoiceError } from './recognizer';

// Just the parts of the Web Speech API we use, so no DOM typings are needed (and none are `any`).
// VERIFY IN BROWSER: the spec (webaudio.github.io/web-speech-api, checked 2026-12-21) names
// `processLocally`, static `available({langs, processLocally})` and `install(...)`; Chrome 139 shipped
// them. Safari and Firefox are not known to; there the answer is "unavailable" and that is correct.
interface AlternativeLike {
  readonly transcript: string;
  readonly confidence: number;
}
interface ResultLike {
  readonly isFinal: boolean;
  readonly length: number;
  readonly [index: number]: AlternativeLike | undefined;
}
interface ResultEventLike {
  readonly resultIndex: number;
  readonly results: { readonly length: number; readonly [index: number]: ResultLike | undefined };
}

export interface WebSpeechInstance {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  /** Optional on purpose: some browsers have no such attribute, and we must be able to see that. */
  processLocally?: boolean;
  onresult: ((event: ResultEventLike) => void) | null;
  onerror: ((event: { readonly error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

interface LocalOptions {
  langs: string[];
  processLocally: boolean;
}

export interface WebSpeechCtor {
  new (): WebSpeechInstance;
  readonly prototype: object;
  available?(options: LocalOptions): Promise<unknown>;
  install?(options: LocalOptions): Promise<unknown>;
}

export interface WebSpeechOptions {
  /** A BCP 47 tag. P0 is English only. */
  readonly lang: string;
  /** How many guesses to ask the engine for (`VOICE_ALTERNATIVES`, thresholds.ts). */
  readonly alternatives: number;
}

/** The language of P0 (design-doc: English voice input only until P1). */
export const P0_LANG = 'en-US';

/** The constructor on a global scope, standard name first. VERIFY IN BROWSER: Chrome also has the `webkit` name. */
export function webSpeechCtor(scope: object): WebSpeechCtor | undefined {
  const found: unknown = Reflect.get(scope, 'SpeechRecognition') ?? Reflect.get(scope, 'webkitSpeechRecognition');
  return typeof found === 'function' ? (found as WebSpeechCtor) : undefined;
}

const STATES: readonly string[] = ['unavailable', 'downloadable', 'downloading', 'available'];
const isAvailability = (s: unknown): s is Availability => typeof s === 'string' && STATES.includes(s);

/**
 * The browser's error code as our typed one. `undefined` for "aborted": that is us letting go, not a fault.
 * VERIFY IN BROWSER: the code names are the spec's SpeechRecognitionErrorCode; Chrome may add others.
 */
export function mapError(code: string): VoiceError | undefined {
  switch (code) {
    case 'aborted':
      return undefined;
    case 'no-speech':
      return 'no-speech';
    case 'not-allowed':
      return 'denied';
    case 'audio-capture':
      return 'no-mic';
    // Local recognition was asked for and cannot be given, or something non-local happened: stop for good.
    case 'service-not-allowed':
    case 'language-not-supported':
    case 'phrases-not-supported':
    case 'network':
      return 'unavailable';
    default:
      return 'failed';
  }
}

const num = (n: unknown): number => (typeof n === 'number' && Number.isFinite(n) ? n : 0);

export function createWebSpeechRecognizer(ctor: WebSpeechCtor, options: WebSpeechOptions): Recognizer {
  const local: LocalOptions = { langs: [options.lang], processLocally: true };
  let resultHandler: (heard: Heard) => void = () => undefined;
  let errorHandler: (error: VoiceError) => void = () => undefined;
  let endHandler: () => void = () => undefined;
  let live: WebSpeechInstance | undefined;

  const detach = (rec: WebSpeechInstance): void => {
    rec.onresult = null;
    rec.onerror = null;
    rec.onend = null;
  };

  function stop(): void {
    const rec = live;
    live = undefined;
    if (rec === undefined) return;
    detach(rec); // nothing more reaches us, even if the browser still has words in flight
    try {
      rec.abort();
    } catch {
      // already stopped
    }
  }

  function deliver(event: ResultEventLike): void {
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const result = event.results[i];
      if (result === undefined || !result.isFinal) continue; // interim guesses are never acted on
      const guesses: Alternative[] = [];
      for (let j = 0; j < result.length; j++) {
        const a = result[j];
        if (a !== undefined && typeof a.transcript === 'string') guesses.push({ transcript: a.transcript, confidence: num(a.confidence) });
      }
      const [best, ...others] = guesses;
      if (best !== undefined) resultHandler({ transcript: best.transcript, confidence: best.confidence, alternatives: others });
    }
  }

  function start(): void {
    stop();
    let rec: WebSpeechInstance;
    try {
      rec = new ctor();
    } catch {
      errorHandler('unavailable');
      return;
    }
    // See the header: present first, then set, then read back. Any doubt means no microphone at all.
    if (!('processLocally' in rec)) return errorHandler('unavailable');
    rec.processLocally = true;
    if (rec.processLocally !== true) return errorHandler('unavailable');
    rec.lang = options.lang;
    rec.continuous = false; // one utterance per press of Talk: the microphone is open only while the visitor speaks
    rec.interimResults = false;
    rec.maxAlternatives = options.alternatives;
    rec.onresult = (event) => {
      if (live === rec) deliver(event);
    };
    rec.onerror = (event) => {
      const mapped = live === rec ? mapError(event.error) : undefined;
      if (mapped !== undefined) errorHandler(mapped);
    };
    rec.onend = () => {
      if (live !== rec) return;
      live = undefined;
      endHandler();
    };
    live = rec;
    try {
      rec.start(); // VERIFY IN BROWSER: this is the call that asks for the microphone, and throws if already started
    } catch {
      live = undefined;
      detach(rec);
      errorHandler('failed');
    }
  }

  function finish(): void {
    // The browser's own stop(): it ends the capture and still delivers what it heard. stop() above is abort().
    try {
      live?.stop();
    } catch {
      // already stopped
    }
  }

  return {
    async availability() {
      // No static `available`, or no attribute to ask with: we cannot prove it is local, so it is not available.
      if (typeof ctor.available !== 'function' || !('processLocally' in ctor.prototype)) return 'unavailable';
      try {
        const status = await ctor.available(local);
        return isAvailability(status) ? status : 'unavailable';
      } catch {
        return 'unavailable'; // for example the page's permissions policy refuses it
      }
    },
    install() {
      // VERIFY IN BROWSER: install() needs transient activation, so it is called with no `await` before it (the click that got us here).
      if (typeof ctor.install !== 'function') return Promise.resolve(false);
      try {
        return ctor.install(local).then(
          (ok) => ok === true,
          () => false,
        );
      } catch {
        return Promise.resolve(false);
      }
    },
    start,
    finish,
    stop,
    onResult(handler) {
      resultHandler = handler;
    },
    onError(handler) {
      errorHandler = handler;
    },
    onEnd(handler) {
      endHandler = handler;
    },
  };
}
