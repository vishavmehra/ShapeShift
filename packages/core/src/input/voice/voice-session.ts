// Voice input for one page: ties a recognizer to the matcher, the confirm ladder and the intent bus.
// No browser API here (the recognizer has it), no timers, no network, no storage, no logging.
//
// What the visitor controls, in this order (accessibility.md 8E, privacy.md):
//   off          the default. Nothing has asked the browser for anything; the microphone is untouched.
//   enable()     the explicit opt-in. Asks each recognizer what it can do (no microphone, no audio).
//   ready        voice is on, microphone closed.
//   talk()       push to talk: the microphone opens for ONE utterance (and only now does the browser
//                ask for permission). The first final result closes it again.
//   endTalk()    the visitor let go of Talk (or pressed it again): the microphone closes now and what was
//                heard is worked out ("transcribing"). A recognizer that ends by itself needs no call.
// If no recognizer can work on this device the status is "unavailable" and that is the end: there is
// no server fallback. Moonshine joins as one more entry in `recognizers`.
//
// Screen changes: the shell calls `screenChanged()`. A half-heard utterance is dropped, so words said
// about one screen can never act on the next (the ladder also re-reads the screen when it matches).
// No transcript is kept: it goes into the ladder and out as a Move, and nowhere else (R6).
import type { IntentBus } from '../intent-bus';
import { ladderStep, START, type DialogView, type LadderEnv, type LadderState } from './ladder';
import type { Lexicon } from './lexicon';
import type { MatchConfig } from './match';
import type { Availability, Recognizer, VoiceError } from './recognizer';
import type { Candidate, Move, PromptKey } from './types';

export type VoiceStatus =
  | 'off'
  | 'checking'
  /** No on-device recognizer works here. Final until the visitor tries enabling again. */
  | 'unavailable'
  /** One works once its language files are downloaded (`install()`). */
  | 'needs-install'
  | 'installing'
  | 'ready'
  | 'listening'
  /** The microphone is closed and the words are being worked out. */
  | 'transcribing'
  | 'denied'
  | 'no-mic';

export interface VoiceDeps {
  /** In order of preference. One that is `available` now beats one that must be downloaded first. */
  readonly recognizers: readonly Recognizer[];
  readonly lexicon: Lexicon;
  readonly config?: MatchConfig;
  /** Voice only ever presses through the bus, so every press is checked there like any other. */
  readonly bus: Pick<IntentBus, 'emit'>;
  /** The controls on the shown screen, in reading order. Read again for every utterance. */
  readonly screen: () => readonly Candidate[];
  /** Our own voice is playing, so what is heard may be an echo. Absent means never. */
  readonly speaking?: () => boolean;
  /** Click the runtime dialog's real Yes and No buttons. Only called after an explicit spoken phrase. */
  readonly dialog: { accept(): void; decline(): void };
  /** Show a copy key's text with `args` filling its placeholders in order. */
  readonly prompt: (key: PromptKey, args: readonly string[]) => void;
  readonly onStatus: (status: VoiceStatus) => void;
  /** Download progress of the chosen recognizer while it installs: bytes so far, bytes in all. */
  readonly onProgress?: (done: number, total: number) => void;
}

export interface VoiceSession {
  status(): VoiceStatus;
  /** The visitor's explicit opt-in. Never opens the microphone. */
  enable(): Promise<VoiceStatus>;
  /** Download the language files. Call straight from the click, before any `await` (browser rule). */
  install(): Promise<VoiceStatus>;
  /** What `install()` will download, in bytes, when the chosen recognizer knows it (for the consent line). */
  installBytes(): number | undefined;
  /** Push to talk. Does nothing unless the status is "ready", so the microphone is never opened unasked. */
  talk(): void;
  /** The visitor is done speaking: close the microphone and work out what was said. */
  endTalk(): void;
  /** Close the microphone now and drop anything not yet heard. */
  stop(): void;
  /** Call on every screen change. */
  screenChanged(): void;
  /** The runtime's dialog opened (its visible button labels) or closed (`null`), by any means. */
  dialog(view: DialogView | null): void;
  /** Turn voice off again: microphone closed, nothing remembered. */
  disable(): void;
}

export function createVoiceSession(d: VoiceDeps): VoiceSession {
  const env: LadderEnv = d.config === undefined ? { lexicon: d.lexicon } : { lexicon: d.lexicon, config: d.config };
  let status: VoiceStatus = 'off';
  let active: Recognizer | undefined;
  let ladder: LadderState = START;
  let utterance = 0; // rises for ever, even across disable(), so a replayed utterance can never count
  let epoch = 0; // bumped by disable(), so an enable() still waiting cannot switch voice on afterwards

  const busy = (): boolean => status === 'listening' || status === 'transcribing';
  const set = (next: VoiceStatus): void => {
    if (next === status) return;
    status = next;
    d.onStatus(next);
  };

  function act(move: Move): void {
    switch (move.do) {
      case 'ignore':
        return;
      case 'press': {
        const r = d.bus.emit(move.candidate.intent, 'voice');
        if (!r.ok) d.prompt('input.voice.refused', []);
        return;
      }
      case 'say':
        d.bus.emit({ kind: 'say', text: move.text }, 'voice');
        return;
      case 'command':
        d.bus.emit(move.intent, 'voice');
        return;
      case 'prompt':
        d.prompt(move.key, move.with);
        return;
      case 'accept':
        d.dialog.accept();
        return;
      case 'decline':
        d.dialog.decline();
        return;
    }
  }

  function heard(text: string): void {
    utterance += 1;
    const utter = { id: utterance, text, overSpeech: d.speaking?.() === true };
    const step = ladderStep(env, ladder, { type: 'heard', utterance: utter, screen: d.screen() });
    ladder = step.state;
    act(step.move);
  }

  function failed(error: VoiceError): void {
    switch (error) {
      case 'no-speech':
        set('ready');
        d.prompt('input.voice.none', []);
        break;
      case 'denied':
        set('denied');
        break;
      case 'no-mic':
        set('no-mic');
        break;
      case 'unavailable':
        set('unavailable');
        break;
      case 'failed':
        set('ready');
        d.prompt('input.voice.failed', []);
        break;
    }
  }

  function attach(r: Recognizer): void {
    // Only while listening or transcribing: a late result after Stop, a screen change or Off is dropped here.
    r.onResult((h) => {
      if (!busy()) return;
      set('ready');
      r.stop(); // one utterance per press: the microphone is closed before anything acts on it
      heard(h.transcript); // the best guess only; the others stay unused until the regression set shows a need
    });
    r.onError((e) => {
      if (!busy()) return;
      r.stop();
      failed(e);
    });
    r.onEnd(() => {
      if (!busy()) return;
      set('ready');
      d.prompt('input.voice.none', []); // it ended with neither words nor an error
    });
    r.onProgress?.((done, total) => d.onProgress?.(done, total));
  }

  async function pick(): Promise<readonly [Recognizer, Availability] | undefined> {
    const asked = await Promise.all(
      d.recognizers.map(async (r): Promise<readonly [Recognizer, Availability]> => {
        try {
          return [r, await r.availability()];
        } catch {
          return [r, 'unavailable'];
        }
      }),
    );
    return asked.find(([, a]) => a === 'available') ?? asked.find(([, a]) => a === 'downloadable' || a === 'downloading');
  }

  function stop(): void {
    if (!busy()) return;
    active?.stop();
    set('ready');
  }

  function endTalk(): void {
    if (status !== 'listening') return;
    set('transcribing'); // before finish(): a recognizer may answer from inside it
    active?.finish();
  }

  return {
    status: () => status,
    installBytes: () => active?.installBytes,
    async enable() {
      if (status !== 'off' && status !== 'unavailable' && status !== 'denied' && status !== 'no-mic') return status;
      const mine = ++epoch;
      set('checking');
      const chosen = await pick();
      if (mine !== epoch) return status;
      if (chosen === undefined) {
        active = undefined;
        set('unavailable');
        return status;
      }
      active = chosen[0];
      attach(chosen[0]);
      set(chosen[1] === 'available' ? 'ready' : 'needs-install');
      return status;
    },
    install() {
      const r = active;
      if (status !== 'needs-install' || r === undefined) return Promise.resolve(status);
      const mine = epoch;
      set('installing');
      return r.install().then(
        (ok) => ok,
        () => false,
      ).then((ok) => {
        if (mine === epoch && status === 'installing') set(ok ? 'ready' : 'needs-install');
        return status;
      });
    },
    talk() {
      const r = active;
      if (status !== 'ready' || r === undefined) return;
      set('listening'); // before start(): a recognizer may report an error from inside start()
      r.start();
    },
    endTalk,
    stop,
    screenChanged: stop,
    dialog(view) {
      ladder = ladderStep(env, ladder, { type: 'dialog', dialog: view }).state;
    },
    disable() {
      epoch += 1;
      active?.stop();
      active?.unload?.(); // models are freed when voice is off (performance.md 12C)
      active = undefined;
      ladder = START;
      set('off');
    },
  };
}
