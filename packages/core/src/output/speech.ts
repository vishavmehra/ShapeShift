// Speech output (docs: design-doc §16 and §20, accessibility 1.4.2, models §5.4, flow S-21).
//
// The rules, in the one place that speaks (`say`):
//  - Off until the visitor turns it on (`enable()`). Nothing here turns it on by itself, and a new controller is off.
//  - Never in lean semantic mode, where a screen-reader user's own AT does the speaking (accessibility §3.1).
//    Going to lean turns speech off and forgets the screen; coming back needs a fresh opt-in.
//  - Only a device-local voice for the page's language (voice-pick.ts). No such voice: nothing is spoken and the
//    state says so, so the control can tell the visitor in words.
//  - A new screen cancels whatever is playing (`screenChanged()`, or `speakScreen()` which replaces it).
//  - The visitor can always stop it (`stop()`), which is what WCAG 1.4.2 asks for.
//  - Two other ways to hear something, both a request and never automatic: a press on one block's "Read aloud"
//    (`speakBlock`, works even while speech is off, never in lean) and a Concierge answer read sentence by sentence
//    (`beginAnswer`, `speakSentence`, only while speech is on, flow S-21).
// The texts are the strings the screen already shows (planUtterances reads them from the plan); this file never
// writes or edits one, never stores one beyond the current screen, and never logs.
import { SPEECH_RATE } from '../config/thresholds';
import type { PresetFamily } from '../types/profile';
import type { Synth } from './synth';
import { pickVoice } from './voice-pick';

export interface SpeechState {
  /** The visitor's opt-in. False until they turn it on. */
  readonly enabled: boolean;
  /** False in lean mode, or where the browser has no speech synthesis: the control is not shown and nothing is spoken. */
  readonly available: boolean;
  /** A device-local voice exists for the page's language. */
  readonly voice: boolean;
  /** Something is being read right now. The shell tells the voice ladder (`overSpeech`) while this is true. */
  readonly speaking: boolean;
}

export interface SpeechOptions {
  /** `browserSynth(window)`, or null where there is none. */
  readonly synth: Synth | null;
  /** BCP 47 of the page's copy, for example `en-IN` or `hi-IN`. */
  readonly locale: string;
  /** The current presentation mode; `lean` means never speak. */
  readonly family: PresetFamily;
  /** Defaults to SPEECH_RATE. */
  readonly rate?: number;
}

export interface Speech {
  readonly state: SpeechState;
  /** The visitor chose to hear screens. Reads the current screen at once (a response to their press). */
  enable(): void;
  disable(): void;
  /** Reads a new screen: stops what was playing, remembers the texts for `repeat`, speaks if enabled. */
  speakScreen(texts: readonly string[]): void;
  /**
   * Reads one block because the visitor pressed its "Read aloud": it speaks even while speech is off (a press is a
   * request), replaces what was playing, and is never remembered for `repeat`. Not in lean. Call only from a press.
   */
  speakBlock(text: string): void;
  /** Starts a Concierge answer: stops what was playing and makes `repeat` read this answer. Not in lean. */
  beginAnswer(): void;
  /**
   * Adds one finished Concierge sentence to the end of what is being read, starting to read if nothing is. Only
   * while speech is on. `verified: true` is the caller saying this is a sentence that passed the fidelity check
   * and is on screen (invariant I4): the type admits no other value, and so does the code.
   */
  speakSentence(text: string, verified: true): void;
  /** Reads the last thing again: the last answer if one was read after the last screen, else the last screen. */
  repeat(): void;
  /** Stops now. The last screen or answer is kept, so `repeat` still works. */
  stop(): void;
  /** Call as a screen starts to change: stops, and forgets the old screen's and answer's text. */
  screenChanged(): void;
  setFamily(family: PresetFamily): void;
  setLocale(locale: string): void;
  /** Returns the function that stops listening. */
  onChange(listener: () => void): () => void;
  dispose(): void;
}

const same = (a: SpeechState, b: SpeechState): boolean =>
  a.enabled === b.enabled && a.available === b.available && a.voice === b.voice && a.speaking === b.speaking;

export function createSpeech(options: SpeechOptions): Speech {
  const { synth } = options;
  const rate = options.rate ?? SPEECH_RATE;
  let family = options.family;
  let locale = options.locale;
  let enabled = false;
  let speaking = false;
  let last: readonly string[] = [];
  let answer: string[] = [];
  let repeatOf: 'screen' | 'answer' = 'screen';
  let generation = 0; // a cancelled run's late `end` or `error` events carry an old number and are ignored
  let pending = 0;
  const listeners = new Set<() => void>();

  const available = (): boolean => synth !== null && family !== 'lean';
  const hasVoice = (): boolean => synth !== null && pickVoice(synth.voices(), locale) !== null;
  const read = (): SpeechState => ({ enabled, available: available(), voice: hasVoice(), speaking });

  let state = read();
  const refresh = (): void => {
    const next = read();
    if (same(state, next)) return;
    state = next;
    for (const listener of [...listeners]) listener();
  };

  const cancel = (): void => {
    const wasSpeaking = speaking;
    generation += 1;
    pending = 0;
    speaking = false;
    // Only when this controller spoke: the page may have its own speech, which a cancel would cut off.
    if (wasSpeaking) synth?.cancel();
  };

  /**
   * The only place that calls `synth.speak`, so the two rules live here: never in lean (`available()`), and only
   * on a request (`enabled`, or `requested` for the press on a block).
   */
  const enqueue = (text: string, requested: boolean): void => {
    if (synth === null || !available() || !(enabled || requested) || text.trim() === '') return;
    const voice = pickVoice(synth.voices(), locale);
    if (voice === null) return;
    const mine = generation;
    pending += 1;
    speaking = true;
    let done = false; // a browser may fire both `end` and `error` for one utterance
    const finished = (): void => {
      if (done || mine !== generation) return;
      done = true;
      pending -= 1;
      if (pending > 0) return;
      speaking = false;
      refresh();
    };
    synth.speak(text, { voice, rate, onEnd: finished, onError: finished });
  };

  /** Replaces whatever is playing with `texts`. */
  const say = (texts: readonly string[], requested = false): void => {
    cancel();
    for (const text of texts) enqueue(text, requested);
  };

  const stopWatching = synth?.onVoicesChanged(refresh) ?? ((): void => undefined);

  return {
    get state() {
      return state;
    },
    enable() {
      if (!available()) return;
      enabled = true;
      say(last);
      refresh();
    },
    disable() {
      enabled = false;
      cancel();
      refresh();
    },
    speakScreen(texts) {
      if (family === 'lean') return;
      last = texts;
      repeatOf = 'screen';
      say(texts);
      refresh();
    },
    speakBlock(text) {
      say([text], true);
      refresh();
    },
    beginAnswer() {
      if (family === 'lean') return;
      cancel();
      answer = [];
      repeatOf = 'answer';
      refresh();
    },
    speakSentence(text, verified) {
      if (verified !== true || family === 'lean' || text.trim() === '') return;
      answer.push(text);
      repeatOf = 'answer';
      enqueue(text, false);
      refresh();
    },
    repeat() {
      say(repeatOf === 'answer' ? answer : last);
      refresh();
    },
    stop() {
      cancel();
      refresh();
    },
    screenChanged() {
      cancel();
      last = [];
      answer = [];
      repeatOf = 'screen';
      refresh();
    },
    setFamily(next) {
      if (next === family) return;
      family = next;
      if (next === 'lean') {
        enabled = false;
        cancel();
        last = [];
        answer = [];
        repeatOf = 'screen';
      }
      refresh();
    },
    setLocale(next) {
      if (next === locale) return;
      locale = next;
      cancel();
      refresh();
    },
    onChange(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    dispose() {
      stopWatching();
      cancel();
      listeners.clear();
    },
  };
}
