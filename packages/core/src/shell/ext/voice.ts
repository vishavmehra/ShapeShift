// Voice on the shell's extension hooks (D-150, accessibility 8E, 2.5.4). The control is <ss-voice-control>; this file only
// connects it to the page the shell runs:
//   boot            make the control (it is in the footer strip) and hand it the shell's words and the way to load voice
//   screen starts   a half-heard utterance is dropped: words about one screen never act on the next
//   screen shown    the same again, and the words are looked up again (a mode switch may have changed the language)
// Off until the visitor taps "Turn on voice": nothing is fetched, asked of the browser or opened before that (the control
// is the opt-in). What voice presses, it presses through the intent bus (`bus.emit(intent, 'voice')`, D-115); a control that
// leads to a write or an irreversible step opens the runtime's dialog and nothing more (the confirm ladder, input/voice).
// `speaking`: while the page is reading aloud, what the microphone hears may be our own voice, so it counts for nothing.
// The chunk comes in through `load` (the page: `() => import('./shapeshift/shapeshift-voice.js')`), so this file has no
// dynamic import of its own and stays out of the way of the S1 guard.
import type { Flags } from '../../config/flags';
import { DEVICE_MEMORY_LOW_GB } from '../../config/thresholds';
import type { CopyLookup } from '../../input/controls/control-view';
import { isLowMemory, readDeviceMemory } from '../../input/controls/device-memory';
import { defineSsVoiceControl, type SsVoiceControl } from '../../input/controls/ss-voice-control';
import type { VoicePort } from '../../input/controls/voice-view';
import type { IntentBus } from '../../input/intent-bus';
import type { Commit } from '../../input/voice/types';
import type { FlowGraph, StepId } from '../../types';
import type { ShellExtension } from '../extensions';
import { speechOf } from '../speech-extension';
import { refusedHandler, type RefusedContext } from './refused';

/** What the lazy chunk (packages/core/voice-entry/entry.ts) is asked for. */
export interface VoiceChunkOptions {
  readonly root: HTMLElement;
  readonly bus: Pick<IntentBus, 'emit'>;
  readonly copy: CopyLookup;
  readonly commitOf: (control: Element) => Commit | undefined;
  readonly speaking: () => boolean;
  /** A model file failed its hash check: voice is off for good. Called with no argument; the shell notes the tier (refused.ts). */
  readonly onRefused: () => void;
}
export interface VoiceChunk {
  createVoice(options: VoiceChunkOptions): VoicePort;
}

type VoiceElement = HTMLElement & Pick<SsVoiceControl, 'copy' | 'flags' | 'load' | 'lowMemory' | 'port' | 'screenChanged'>;

export interface VoiceExtensionOptions {
  /** `() => import('./shapeshift/shapeshift-voice.js')`. Rejects when the script cannot be had (the control says so in words). */
  readonly load: () => Promise<VoiceChunk>;
  /** Which controls are offered (config/flags.ts); absent: the defaults. */
  readonly flags?: Flags;
  /** Also called (with nothing about the file) when a model file failed its hash check, after which voice stays off (models.md section 6). The shell notes `ss.fallback{tier:"model-integrity"}` either way. */
  readonly onRefused?: () => void;
  /**
   * The device memory in GB at or under which the first tap shows a warning and fetches nothing until the visitor goes on (T-540).
   * Default: DEVICE_MEMORY_LOW_GB (thresholds.ts, performance.md 9B); a page or a test may pass another. Browsers that report no memory never warn.
   */
  readonly lowMemoryGb?: number;
  /** The element to use. Default `<ss-voice-control>`; tests pass a plain element. */
  readonly makeControl?: (doc: Document) => VoiceElement;
}

/**
 * What a press of the screen's forward button leads to, read from the flow: a write or an irreversible step is `commit`,
 * and voice then answers only to that button's own label (no hidden word presses it). Over-marking is the safe side.
 */
export function commitOfStep(graph: FlowGraph, step: StepId | undefined): Commit | undefined {
  const here = graph.steps.find((s) => s.id === step);
  if (here === undefined) return undefined;
  const next = 'next' in here ? graph.steps.find((s) => s.id === here.next) : undefined;
  if (here.kind === 'irreversible' || here.kind === 'review' || next?.kind === 'irreversible') return 'irreversible';
  if (here.kind === 'write' || next?.kind === 'write') return 'write';
  return undefined;
}

const makeDefault = (doc: Document): VoiceElement => {
  defineSsVoiceControl();
  return doc.createElement('ss-voice-control');
};

export function voiceExtension(options: VoiceExtensionOptions): ShellExtension {
  let control: VoiceElement | null = null;
  let lookup: CopyLookup | undefined;
  let step: StepId | undefined; // the step on screen, for commitOf
  return {
    onBoot(ctx: RefusedContext) {
      const el = (options.makeControl ?? makeDefault)(ctx.root.ownerDocument);
      const words: CopyLookup = (key, values) => ctx.copyFor(ctx.site.locale())(key, values);
      lookup = words;
      if (options.flags !== undefined) el.flags = options.flags;
      el.lowMemory = isLowMemory(readDeviceMemory(ctx.root.ownerDocument.defaultView?.navigator), options.lowMemoryGb ?? DEVICE_MEMORY_LOW_GB);
      el.copy = words;
      el.load = async () => {
        const chunk = await options.load();
        return chunk.createVoice({
          root: ctx.root,
          bus: ctx.bus,
          copy: words,
          commitOf: (button) => (button.getAttribute('data-ss-action') === 'next' ? commitOfStep(ctx.store.graph, step) : undefined),
          speaking: () => speechOf()?.state.speaking === true,
          onRefused: refusedHandler(ctx, options.onRefused),
        });
      };
      control = el;
      return () => {
        el.port?.off();
        el.remove();
        control = null;
        lookup = undefined;
        step = undefined;
      };
    },
    footerControls: () => (control === null ? [] : [control]),
    onScreenStart: () => control?.screenChanged(),
    onScreen(screen) {
      step = screen.step;
      control?.screenChanged();
      if (control !== null && lookup !== undefined) control.copy = lookup; // words again, in the language now shown
    },
  };
}
