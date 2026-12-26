// Speech output on the shell's extension hooks (D-163, design-doc §16, accessibility 1.4.2). The controller is
// output/speech.ts; this file only connects it:
//   boot            one controller for the page, the footer toggle, the "Read aloud" buttons of single blocks
//   screen starts   what was playing stops (a commit may take a second to audit)
//   screen shown    follow the mode and language, bring the block buttons alive, read the screen the visitor sees
//   repeat intent   read the last thing again
//   dialog opening  stop, so speech never talks over a confirmation (the runtime's dialog owns its words, R3)
// Off until the visitor turns it on, or until a preset whose speech is 'on' was chosen (`on`: choosing it is the
// opt-in, D-163). Never in lean (the controller refuses). The words are the ones the screen shows, taken from the
// renderer's own copy resolution (`ScreenShown.source`), so a model rewording is spoken only after the fidelity check (I4).
import type { SpeakControl } from '../catalog/ss-speak-toggle';
import { bindBlockReaders, type BlockReaders } from '../output/block-readers';
import { planUtterances } from '../output/plan-text';
import { createSpeech, type Speech } from '../output/speech';
import { browserSynth, type Synth } from '../output/synth';
import type { ShellExtension } from './extensions';

export interface SpeechExtensionOptions {
  /** The synthesis to use; absent: the page's own `speechSynthesis` (null where there is none). Tests pass a fake. */
  readonly synth?: Synth | null;
  /** The visitor chose a preset whose speech is 'on': turn it on once, after the first screen (D-163). */
  readonly on?: boolean;
  /** The toggle element. Default `<ss-speak-toggle>`; tests pass a plain element. */
  readonly makeToggle?: (doc: Document) => HTMLElement & { control: SpeakControl | null };
}

/** The speech controller of the page that is running, for the voice ladder's `overSpeech` (null before boot). */
let current: Speech | null = null;
export const speechOf = (): Speech | null => current;

const toggleOf = (doc: Document): HTMLElement & { control: SpeakControl | null } =>
  doc.createElement('ss-speak-toggle') as HTMLElement & { control: SpeakControl | null };

export function speechExtension(options: SpeechExtensionOptions = {}): ShellExtension {
  let speech: Speech | null = null;
  let blocks: BlockReaders | null = null;
  let toggle: (HTMLElement & { control: SpeakControl | null }) | null = null;
  let first = true;
  return {
    onBoot(ctx) {
      const doc = ctx.root.ownerDocument;
      const win = doc.defaultView;
      const synth = options.synth !== undefined ? options.synth : win === null ? null : browserSynth(win);
      const made = createSpeech({ synth, locale: ctx.locale, family: ctx.mode });
      speech = made;
      current = made;
      blocks = bindBlockReaders(ctx.root, made);
      toggle = (options.makeToggle ?? toggleOf)(doc);
      toggle.control = made;
      return () => {
        blocks?.unbind();
        made.dispose();
        toggle?.remove();
        if (current === made) current = null;
        speech = null;
        blocks = null;
        toggle = null;
      };
    },
    footerControls: () => (toggle === null ? [] : [toggle]),
    onScreenStart: () => speech?.screenChanged(),
    onScreen(screen) {
      if (speech === null) return;
      speech.setFamily(screen.mode);
      speech.setLocale(screen.locale);
      blocks?.sync(); // before the screen is read, so the buttons already say the right words
      speech.speakScreen(planUtterances(screen.plan, screen.source));
      if (first && options.on === true) speech.enable(); // reads the screen just shown; refused in lean
      first = false;
    },
    onIntent(intent) {
      if (intent.kind === 'repeat') speech?.repeat();
    },
    onDialog: () => speech?.stop(),
  };
}
