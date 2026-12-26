// The small seam between "something that turns speech into words" and the rest of voice input.
// Two things sit behind it: the browser's on-device recognizer (web-speech.ts) and Moonshine, served
// from our own origin (moonshine.ts), for browsers that have no on-device recognizer. A session takes a
// list of them in order of preference. Types only: no code, no browser.
//
// Privacy rules every recognizer must keep (privacy.md, flow.md S-22):
//   - on this device only. A recognizer that cannot do that says "unavailable"; there is no server
//     fallback and no "ask the browser vendor" mode.
//   - `availability()` never opens the microphone. `start()` is the only call that does, and the
//     session calls it only after the visitor opted in and pressed Talk.
//   - it keeps nothing: a result is handed over once, and no transcript is stored or logged.

/** What this device can do right now, as the Web Speech spec names it. */
export type Availability = 'unavailable' | 'downloadable' | 'downloading' | 'available';

/** Why listening stopped without words. Typed so the shell shows the right copy key, not a raw string. */
export type VoiceError =
  /** Nothing was said. Not a fault: ask again. */
  | 'no-speech'
  /** The visitor or the browser blocked the microphone. */
  | 'denied'
  /** No microphone was found. */
  | 'no-mic'
  /** On-device recognition cannot be used (language, policy or a result that was not local). Final: never retried. */
  | 'unavailable'
  /** Anything else. Listening is over; the visitor can press Talk again. */
  | 'failed';

export interface Alternative {
  readonly transcript: string;
  /** 0 to 1 as the engine reports it; not used to decide anything (technical-doc §5.7). */
  readonly confidence: number;
}

/** One finished utterance. Interim guesses never reach here. */
export interface Heard {
  /** The engine's best guess. */
  readonly transcript: string;
  readonly confidence: number;
  /** The other guesses, best first. May be empty. */
  readonly alternatives: readonly Alternative[];
}

export interface Recognizer {
  /** Cheap and silent: no microphone, no prompt, no audio. */
  availability(): Promise<Availability>;
  /**
   * Fetch the on-device language files. The browser needs a click or key press (transient
   * activation), so call it straight from that handler, before any `await`. Resolves true when ready.
   */
  install(): Promise<boolean>;
  /** Open the microphone for one utterance. The caller already has the visitor's opt-in. */
  start(): void;
  /** The visitor is done speaking: close the microphone and deliver what was heard (a result, an error or an end follows). */
  finish(): void;
  /** Release the microphone now. Whatever was not yet delivered is dropped. */
  stop(): void;
  /** Free what was loaded (models, memory). The session calls it when voice is turned off. */
  unload?(): void;
  /** Bytes `install()` will download, when known, so the consent line can say so before anything is fetched. */
  readonly installBytes?: number;
  /** Progress of `install()` (and of a first Talk that has to fetch): bytes so far, bytes in all. One handler; a later call replaces it. */
  onProgress?(handler: (done: number, total: number) => void): void;
  /** One handler each; a later call replaces the earlier one. */
  onResult(handler: (heard: Heard) => void): void;
  onError(handler: (error: VoiceError) => void): void;
  /** The microphone closed (after a result, an error or silence). */
  onEnd(handler: () => void): void;
}
