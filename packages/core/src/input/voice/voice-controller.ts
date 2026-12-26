// Voice for one page, from the visitor's side: what is shown (the `VoicePort` the control element reads) and the
// session behind it (voice-session.ts: recognizer, matcher, confirm ladder, intent bus). Lives in the lazy voice chunk.
//
// Opt-in, in order, and each step needs the visitor: `enable()` (asks what this device can do; the microphone stays
// closed), `install()` (a download, only when one is needed), `talk()` (the microphone opens for ONE utterance and
// closes when it is done). `off()` closes everything and frees the model. A screen change drops a half-heard
// utterance (`screenChanged()`), and the dialog watcher tells the confirm ladder about the runtime's dialog, so a
// spoken "confirm" can click that dialog's real accept button and nothing else can (flow.md S-22, three rungs).
// The words the visitor said are never stored here: a message holds a copy key and the label it names (R6).
import type { IntentBus } from '../intent-bus';
import type { CopyLookup, CopyRef } from '../controls/control-view';
import type { VoicePort } from '../controls/voice-view';
import type { DialogWatch } from './dialog-watch';
import { lexiconFrom } from './lexicon';
import type { DialogView } from './ladder';
import type { MatchConfig } from './match';
import type { Recognizer } from './recognizer';
import type { Candidate, PromptKey } from './types';
import { createVoiceSession, type VoiceStatus } from './voice-session';

export interface VoiceControllerDeps {
  /** In order of preference; see voice-session.ts. */
  readonly recognizers: readonly Recognizer[];
  /** The shell's copy lookup: the matcher's word lists and every message come from the copy table. */
  readonly copy: CopyLookup;
  readonly bus: Pick<IntentBus, 'emit'>;
  /** The controls on the shown screen in reading order (candidates.ts). Read again for every utterance. */
  readonly screen: () => readonly Candidate[];
  /** Start watching for the runtime's dialog (dialog-watch.ts). Called when voice is switched on, stopped when it is switched off. */
  readonly watchDialog: (onView: (view: DialogView | null) => void) => DialogWatch;
  /** Our own voice is playing, so what is heard may be an echo. Absent means never. */
  readonly speaking?: () => boolean;
  readonly config?: MatchConfig;
}

/** The named placeholders of each message, in the order the session fills them (the copy table's `params`). */
const NAMES: Readonly<Record<PromptKey, readonly string[]>> = {
  'input.voice.ask': ['option'],
  'input.voice.ask.which': ['first', 'second'],
  'input.voice.none': [],
  'input.voice.confirm.prompt': ['accept'],
  'input.voice.refused': [],
  'input.voice.failed': [],
};

const BYTES_PER_MB = 1_000_000; // the same "MB" the head pointer's size line uses (head-entry/entry.ts)

export function createVoiceController(d: VoiceControllerDeps): VoicePort {
  const listeners = new Set<() => void>();
  let status: VoiceStatus = 'off';
  let progress: number | undefined;
  let message: CopyRef | undefined;
  let dialogOpen = false;
  let hint: CopyRef | undefined; // what to say to confirm, while the runtime's dialog is open
  let watch: DialogWatch | undefined;
  const notify = (): void => listeners.forEach((l) => l());

  const session = createVoiceSession({
    recognizers: d.recognizers,
    lexicon: lexiconFrom((key) => d.copy(key)),
    ...(d.config === undefined ? {} : { config: d.config }),
    bus: d.bus,
    screen: d.screen,
    ...(d.speaking === undefined ? {} : { speaking: d.speaking }),
    dialog: { accept: () => watch?.accept(), decline: () => watch?.decline() },
    prompt(key, args) {
      const names = NAMES[key];
      message = { key, values: Object.fromEntries(names.map((name, i) => [name, args[i] ?? ''])) };
      notify();
    },
    onStatus(next) {
      status = next;
      if (next === 'listening') message = undefined;
      else if (next === 'ready' && message === undefined) message = hint; // back from a silent turn: the phrase is still the answer
      if (next !== 'installing') progress = undefined;
      notify();
    },
    onProgress(done, total) {
      progress = total > 0 ? done / total : undefined;
      notify();
    },
  });

  return {
    state() {
      const bytes = session.installBytes();
      return { status, progress, sizeMb: bytes === undefined ? undefined : Math.max(1, Math.round(bytes / BYTES_PER_MB)), message, dialogOpen };
    },
    subscribe(onChange) {
      listeners.add(onChange);
      return () => void listeners.delete(onChange);
    },
    async enable() {
      watch ??= d.watchDialog((view) => {
        session.dialog(view);
        dialogOpen = view !== null;
        // The visitor is told the phrase that confirms, before they press Talk in the dialog (the label is the dialog's own button text).
        hint = view === null ? undefined : { key: 'input.voice.confirm.prompt', values: { accept: view.accept } };
        message = hint;
        notify();
      });
      await session.enable();
    },
    install() {
      message = undefined;
      void session.install().then((after) => {
        if (after !== 'needs-install') return;
        message = { key: 'input.voice.install.failed' }; // it did not finish, or a file did not match its pinned hash
        notify();
      });
    },
    talk() {
      if (status === 'listening') session.endTalk();
      else session.talk();
    },
    stop() {
      session.stop();
    },
    off() {
      session.disable();
      watch?.stop();
      watch = undefined;
      message = undefined;
      hint = undefined;
      dialogOpen = false;
    },
    screenChanged() {
      session.screenChanged();
      if (message !== undefined) {
        message = undefined;
        notify();
      }
    },
  };
}
