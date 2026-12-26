// A stand-in for the browser's speechSynthesis (as the `Synth` the controller talks to), so speech runs with no
// browser and no audio. It records every `speak`, and lets a test play the browser's part: an utterance ends, an
// utterance fails, the voice list changes. Like Chrome, `cancel()` fails every queued utterance (here at once, which
// is the harder case for the controller: late events arrive while it is still working).
import type { SpeakOptions, Synth, VoiceLike } from '../../src/output/synth';

export const voice = (lang: string, extra: Partial<VoiceLike> = {}): VoiceLike => ({
  name: `Voice ${lang}${extra.localService === false ? ' (online)' : ''}`,
  lang,
  localService: true,
  default: false,
  ...extra,
});

export const EN_IN = voice('en-IN');
export const HI_IN = voice('hi-IN');

export interface Queued {
  readonly text: string;
  readonly options: SpeakOptions;
  ended: boolean;
}

export class FakeSynth implements Synth {
  /** Every `speak` call ever made, in order. */
  readonly calls: Queued[] = [];
  cancels = 0;
  listeners = 0;
  #voices: readonly VoiceLike[];
  readonly #changed = new Set<() => void>();

  constructor(voices: readonly VoiceLike[] = [EN_IN, HI_IN]) {
    this.#voices = voices;
  }

  /** Utterances the browser still holds: spoken, not yet ended, not cancelled. */
  get queue(): readonly Queued[] {
    return this.calls.filter((call) => !call.ended);
  }

  voices(): readonly VoiceLike[] {
    return this.#voices;
  }
  speak(text: string, options: SpeakOptions): void {
    this.calls.push({ text, options, ended: false });
  }
  cancel(): void {
    this.cancels += 1;
    for (const call of this.queue) {
      call.ended = true;
      call.options.onError(); // Chrome: "canceled" or "interrupted"
    }
  }
  onVoicesChanged(listener: () => void): () => void {
    this.#changed.add(listener);
    this.listeners += 1;
    return () => {
      this.#changed.delete(listener);
      this.listeners -= 1;
    };
  }

  /** The browser finished the oldest queued utterance. */
  end(): void {
    const next = this.queue[0];
    if (next === undefined) return;
    next.ended = true;
    next.options.onEnd();
  }
  /** The browser failed the oldest queued utterance. */
  fail(): void {
    const next = this.queue[0];
    if (next === undefined) return;
    next.ended = true;
    next.options.onError();
  }
  endAll(): void {
    while (this.queue.length > 0) this.end();
  }
  /** The OS voice list changed (Chrome fills it after load). */
  setVoices(voices: readonly VoiceLike[]): void {
    this.#voices = voices;
    for (const listener of [...this.#changed]) listener();
  }
}
