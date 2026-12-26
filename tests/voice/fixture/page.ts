// The voice proof page's script: the real catalog, the real intent bus and tap path, the real dialog presenter standing
// in for the runtime's confirmation, the real <ss-voice-control>, and the built voice chunk (/shapeshift/shapeshift-voice.js)
// loaded lazily from it, the way a site does. The only fake is the recognizer (a test hook: no microphone, no model), unless
// the page is opened with ?real=1, which uses the chunk's own recognizers. Nothing here is a copy of product logic.
import axe from 'axe-core';
import { registerCatalog } from '../../../packages/core/src/catalog/register';
import type { SsDialogPresenter } from '../../../packages/core/src/catalog/ss-dialog-presenter';
import { resolveFlags } from '../../../packages/core/src/config/flags';
import { ANNOUNCE_MIN_GAP_MS, DEVICE_MEMORY_LOW_GB } from '../../../packages/core/src/config/thresholds';
import { isLowMemory, readDeviceMemory } from '../../../packages/core/src/input/controls/device-memory';
import { defineSsVoiceControl, type SsVoiceControl } from '../../../packages/core/src/input/controls/ss-voice-control';
import { createIntentBus } from '../../../packages/core/src/input/intent-bus';
import { domTargets } from '../../../packages/core/src/input/dom-targets';
import type { Availability, Heard, Recognizer, VoiceError } from '../../../packages/core/src/input/voice/recognizer';
import { listenForTaps } from '../../../packages/core/src/shell/intents';
import { copy } from '../../../packages/core/test/input/controls/copy-fixture';

export interface FakeOptions {
  availability: Availability;
  /** `ok`: the download finishes at once; `hang`: it stops at half. */
  install: 'ok' | 'hang';
}
export interface Hooks {
  /** What the next enable() will find, and how an install goes. */
  configure(o: Partial<FakeOptions>): void;
  /** The fake recognizer heard these words as one finished utterance. */
  hear(text: string): void;
  fail(error: VoiceError): void;
  calls(): Record<'availability' | 'start' | 'finish' | 'stop' | 'install' | 'unload', number>;
  /** What the "runtime" did: how many bookings it confirmed, and each dialog decision. */
  runtime(): { booked: number; decisions: string[]; taps: string[] };
  dialogOpen(): boolean;
  /** Feature flags (config/flags.ts), as the shell would hand them to the control. */
  setFlags(flags: Record<string, unknown>): void;
  /** The partner-window prompt: a dialog the ports mark `data-ss-real-gesture`, because a browser opens a window only for a real tap. */
  windowPrompt(): void;
  screenChanged(): void;
  runAxe(): Promise<{ violations: string[]; incomplete: string[] }>;
}
declare global {
  interface Window {
    ssVoiceTest: Hooks;
  }
}

registerCatalog({ announceMinGapMs: ANNOUNCE_MIN_GAP_MS });
defineSsVoiceControl();

const byId = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (el === null) throw new Error(`no element #${id}`);
  return el as T;
};
const root = byId('ss-root');
const presenter = byId<SsDialogPresenter>('presenter');
const voice = byId<SsVoiceControl>('voice');

// The "runtime": a Book press asks for confirmation through the real dialog; only an accept books.
const seen = { booked: 0, decisions: [] as string[], taps: [] as string[] };
const bus = createIntentBus({
  targets: domTargets(root),
  sink: async (tap) => {
    seen.taps.push(`${tap.action}${tap.via === undefined ? '' : `:${tap.via}`}`);
    if (tap.action !== '$flow.next') return true;
    const decision = await presenter.present({ heading: 'Book this room?', paragraphs: ['Garden room, two nights.'], declineLabel: 'No, go back', acceptLabel: 'Yes, book it' });
    seen.decisions.push(decision);
    if (decision === 'accept') seen.booked += 1;
    return decision === 'accept';
  },
});
listenForTaps(root, (tap) => void bus.submit(tap));

// The fake recognizer: a stand-in for the browser's and Moonshine (no microphone, no model).
const opts: FakeOptions = { availability: 'available', install: 'ok' };
const calls = { availability: 0, start: 0, finish: 0, stop: 0, install: 0, unload: 0 };
let onResult: (h: Heard) => void = () => undefined;
let onError: (e: VoiceError) => void = () => undefined;
let onProgress: (done: number, total: number) => void = () => undefined;
const fake: Recognizer = {
  installBytes: 46_000_000,
  availability: () => (calls.availability++, Promise.resolve(opts.availability)),
  install: () => {
    calls.install += 1;
    onProgress(23_000_000, 46_000_000);
    if (opts.install === 'hang') return new Promise<boolean>(() => undefined);
    opts.availability = 'available';
    return Promise.resolve(true);
  },
  start: () => void (calls.start += 1),
  finish: () => void (calls.finish += 1),
  stop: () => void (calls.stop += 1),
  unload: () => void (calls.unload += 1),
  onResult: (h) => void (onResult = h),
  onError: (h) => void (onError = h),
  onEnd: () => undefined,
  onProgress: (h) => void (onProgress = h),
};

const real = new URLSearchParams(location.search).has('real');
voice.copy = copy;
// What shell/ext/voice.ts does for a site: a device reporting little memory is warned before anything is fetched (T-540, tests/voice/low-memory.pw.ts).
voice.lowMemory = isLowMemory(readDeviceMemory(navigator), DEVICE_MEMORY_LOW_GB);
voice.load = async () => {
  const url = '/shapeshift/shapeshift-voice.js'; // a variable, so the bundler leaves it alone
  const chunk = (await import(url)) as { createVoice(o: unknown): never };
  return chunk.createVoice({
    root,
    bus,
    copy,
    // Pressing Book leads to the dialog, an irreversible step; nothing else on this page does.
    commitOf: (el: Element) => (el.getAttribute('data-ss-action') === 'next' ? 'irreversible' : undefined),
    ...(real ? {} : { recognizers: [fake] }),
  });
};

const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];
const summarise = (results: readonly axe.Result[]): string[] => results.map((r) => `${r.id}: ${r.nodes.map((n) => String(n.target)).join(' | ')}`);

window.ssVoiceTest = {
  configure: (o) => void Object.assign(opts, o),
  hear: (transcript) => onResult({ transcript, confidence: 1, alternatives: [] }),
  fail: (e) => onError(e),
  calls: () => ({ ...calls }),
  runtime: () => ({ booked: seen.booked, decisions: [...seen.decisions], taps: [...seen.taps] }),
  dialogOpen: () => presenter.isOpen,
  setFlags: (flags) => void (voice.flags = resolveFlags(flags)),
  windowPrompt() {
    const decision = presenter.present({ heading: 'Open the partner site?', paragraphs: ['It opens in a new window.'], declineLabel: 'Stay here', acceptLabel: 'Open it' });
    presenter.querySelector('dialog')?.setAttribute('data-ss-real-gesture', '');
    void decision.then((d) => seen.decisions.push(`window:${d}`));
  },
  screenChanged: () => voice.screenChanged(),
  async runAxe() {
    const results = await axe.run(document, { runOnly: { type: 'tag', values: AXE_TAGS } });
    return { violations: summarise(results.violations), incomplete: summarise(results.incomplete) };
  },
};
