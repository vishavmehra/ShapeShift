// The browser's speechSynthesis, behind a small interface so the speech controller can be proven with a
// fake. Only the browser's own API is touched here: no fetch, no storage, no logging, no timers.
//
// Privacy (R6): the text goes to an OS voice ON THIS DEVICE. Choosing only device-local voices is voice-pick.ts's
// job; this file just hands the chosen voice to the browser.

/** The parts of a SpeechSynthesisVoice we read. */
export interface VoiceLike {
  readonly name: string;
  /** BCP 47, for example `hi-IN` (Android Chrome writes `hi_IN`). */
  readonly lang: string;
  /** True for a voice that runs on this device; false for one that sends the text to a server. */
  readonly localService: boolean;
  readonly default: boolean;
}

export interface SpeakOptions {
  readonly voice: VoiceLike;
  readonly rate: number;
  /** Called once when the text has been read. */
  readonly onEnd: () => void;
  /** Called once if the browser could not read it, or if the speech was cut short. */
  readonly onError: () => void;
}

export interface Synth {
  /** Voices known right now. Chrome returns none until `onVoicesChanged` fires once. */
  voices(): readonly VoiceLike[];
  /** Queues one utterance behind any already queued. */
  speak(text: string, options: SpeakOptions): void;
  /** Drops the queue and stops the current utterance. */
  cancel(): void;
  /** Returns the function that stops listening. */
  onVoicesChanged(listener: () => void): () => void;
}

// Just the parts of the Web Speech synthesis API we use, so nothing here is `any`.
interface UtteranceLike {
  voice: unknown;
  lang: string;
  rate: number;
  onend: (() => void) | null;
  onerror: (() => void) | null;
}
interface SynthesisApi {
  speak(utterance: UtteranceLike): void;
  cancel(): void;
  getVoices(): readonly VoiceLike[];
  addEventListener(type: 'voiceschanged', listener: () => void): void;
  removeEventListener(type: 'voiceschanged', listener: () => void): void;
}
type UtteranceCtor = new (text: string) => UtteranceLike;

/**
 * The synthesis API on a global scope, or null when the browser has none (the speech control then stays hidden).
 * VERIFY IN BROWSER: `speechSynthesis` and `SpeechSynthesisUtterance` exist in Chrome, Firefox and Safari;
 * `voice`, `lang`, `rate`, `onend`, `onerror` and `speak`, `cancel`, `getVoices` as used below (MDN, checked 2026-12-22).
 */
export function browserSynth(scope: object): Synth | null {
  const api: unknown = Reflect.get(scope, 'speechSynthesis');
  const ctor: unknown = Reflect.get(scope, 'SpeechSynthesisUtterance');
  if (typeof api !== 'object' || api === null || typeof ctor !== 'function') return null;
  const synth = api as SynthesisApi;
  const Utterance = ctor as UtteranceCtor;
  // Chrome may collect an utterance that nothing references before it has finished, and then never fires `end`
  // (a long-standing bug). Keeping them here until they finish prevents that.
  const live = new Set<UtteranceLike>();

  return {
    voices: () => [...synth.getVoices()],
    speak(text, { voice, rate, onEnd, onError }) {
      const utterance = new Utterance(text);
      // The browser wants its own voice object back; `voice` came from `voices()`, so it is one.
      utterance.voice = voice;
      utterance.lang = voice.lang;
      utterance.rate = rate;
      utterance.onend = () => {
        live.delete(utterance);
        onEnd();
      };
      // VERIFY IN BROWSER: cancel() ends the queued utterances with an `error` event in Chrome ("canceled" or
      // "interrupted") and with `end` in some others; the controller ignores events from a cancelled run either way.
      utterance.onerror = () => {
        live.delete(utterance);
        onError();
      };
      live.add(utterance);
      // VERIFY IN BROWSER: Chrome and Safari may ignore speak() until the page has had a click or key (autoplay
      // policy), so a first screen shown before any gesture can be silent; turning speech on is itself a gesture.
      synth.speak(utterance);
    },
    cancel() {
      synth.cancel();
      live.clear();
    },
    onVoicesChanged(listener) {
      // VERIFY IN BROWSER: `voiceschanged` fires when the list first fills (Chrome) and when voices are added or removed.
      synth.addEventListener('voiceschanged', listener);
      return () => synth.removeEventListener('voiceschanged', listener);
    },
  };
}
