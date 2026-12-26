/**
 * Test-only bundle entry (never shipped): the real catalog, the real speech controller and plan walker, a FAKE synthesis
 * (the unit tests' FakeSynth, so no audio and no voices needed), and axe-core. Exposes window.ssSpeech.
 * `show()` does what the shell and the renderer will: screenChanged(), draw the screen from the plan (with a hidden
 * "Read aloud" ss-button after each text block, and `data-ss-original` on a block whose original text was kept after a
 * fidelity failure), move focus to its h1, sync the block buttons, speakScreen(planUtterances).
 * Nodes are built with createElement/setAttribute/textContent only (R4).
 */
import axe from 'axe-core';
import { setCatalogCopy } from '../../../packages/core/src/catalog/catalog-copy';
import { registerCatalog } from '../../../packages/core/src/catalog/register';
import { defineSsSpeakToggle } from '../../../packages/core/src/catalog/ss-speak-toggle';
import { ANNOUNCE_MIN_GAP_MS, DATE_DEFAULT_WINDOW_DAYS } from '../../../packages/core/src/config/thresholds';
import en from '../../../packages/core/src/copy/en.json';
import { BLOCK_READER_ATTR, bindBlockReaders, ORIGINAL_ATTR, type BlockReaders } from '../../../packages/core/src/output/block-readers';
import { PART_KEY, planUtterances, type SpokenSource } from '../../../packages/core/src/output/plan-text';
import { createSpeech, type Speech, type SpeechState } from '../../../packages/core/src/output/speech';
import { browserSynth } from '../../../packages/core/src/output/synth';
import { PLAN_VERSION, type BindingPath, type CopyKey, type ScreenPlan, type StepId } from '../../../packages/core/src/types';
import type { PresetFamily } from '../../../packages/core/src/types/profile';
import { EN_IN, FakeSynth, HI_IN, voice } from '../../../packages/core/test/output/fake-synth';

registerCatalog({ announceMinGapMs: ANNOUNCE_MIN_GAP_MS, dateDefaultWindowDays: DATE_DEFAULT_WINDOW_DAYS });
defineSsSpeakToggle();

export type VoiceSet = 'both' | 'none' | 'online-only';
export interface StartOptions {
  readonly family: PresetFamily;
  readonly voices: VoiceSet;
  readonly locale?: string;
  /** A preset with speech on (D-163): the shell calls enable() at boot. Never in lean (enable() refuses). */
  readonly speechOn?: boolean;
}
export interface AxeSummary {
  readonly violations: readonly string[];
  readonly incomplete: readonly string[];
}
export interface RealApi {
  readonly present: boolean;
  readonly voices: number;
  readonly local: number;
  readonly shapesOk: boolean;
  /** What happened to a real utterance that was cancelled at once; null when there is no local voice to try. */
  readonly cancelled: 'error' | 'end' | 'none' | null;
}
export interface SpeechFixture {
  start(options: StartOptions): void;
  /** Like start(), but with the engine's own speechSynthesis (or none), not the fake. */
  startReal(options: { readonly family: PresetFamily; readonly locale: string }): void;
  /** A screen change: 1 is a question, 2 a review with a price, 3 is page 2 of 3 with a kept-original block. */
  show(screen: 1 | 2 | 3): void;
  /** The Concierge starts an answer (the shell calls this when a question is sent). */
  beginAnswer(): void;
  /** The Concierge has one more vetted sentence. */
  sentence(text: string): void;
  setFamily(family: PresetFamily): void;
  /** Replaces words in the catalog copy table (a language switch). */
  setCopy(patch: Readonly<Record<string, string>>): void;
  /** The controller's own enable(), as code (not a press): in lean it must do nothing. */
  enableFromCode(): void;
  state(): SpeechState;
  /** Every text ever given to the (fake) browser to speak, in order. */
  spoken(): string[];
  /** The language of the voice each of those texts was given. */
  voiceLangs(): string[];
  queue(): string[];
  cancels(): number;
  runAxe(): Promise<AxeSummary>;
  /** The real window.speechSynthesis: its shape, and (with a local voice) what a cancelled utterance does. */
  probeRealApi(): Promise<RealApi>;
}

declare global {
  interface Window {
    ssSpeech: SpeechFixture;
  }
}

const key = (k: string): CopyKey => k as CopyKey;
const path = (p: string): BindingPath => p as BindingPath;
const plan = (nodes: ScreenPlan['nodes']): ScreenPlan => ({
  v: PLAN_VERSION,
  catalog: '0',
  step: 'fixture' as StepId,
  class: 'C3',
  nodes,
  moreDetails: [],
  source: 'shipped',
});

// The copy these two screens use (the shell would resolve the same keys through resolveCopy).
const TABLE: Readonly<Record<string, readonly string[]>> = {
  'room.title': ['Choose your room'],
  'room.intro': ['Two rooms are free for your dates.'],
  'room.legend': ['Which room would you like?'],
  'room.go': ['Continue'],
  'room.rules': ['Cancel for free until 1 January.'], // the original copy: a model wording of it was rejected
  'review.title': ['Check your booking'],
  'review.stay': ['Your stay'],
  'review.room': ['Room'],
  'review.room.value': ['Sea view'],
  'review.total': ['Total'],
  '$data.quote.total': ['₹4,500'],
};
const SCREENS: Readonly<Record<1 | 2 | 3, ScreenPlan>> = {
  1: plan([
    { c: 'ss-heading', level: 1, text: key('room.title') },
    { c: 'ss-text-block', text: key('room.intro') },
    { c: 'ss-choice-list', legend: key('room.legend') },
    { c: 'ss-button', label: key('room.go') },
  ]),
  2: plan([
    { c: 'ss-heading', level: 1, text: key('review.title') },
    {
      c: 'ss-review',
      groups: [
        {
          id: 'stay',
          label: key('review.stay'),
          lines: [
            { term: key('review.room'), value: key('review.room.value') },
            { term: key('review.total'), value: path('$data.quote.total'), kind: 'total' },
          ],
        },
      ],
    },
  ]),
  3: {
    ...plan([
      { c: 'ss-heading', level: 1, text: key('room.title') },
      { c: 'ss-text-block', text: key('room.intro') },
      { c: 'ss-text-block', text: key('room.rules') },
    ]),
    page: { index: 1, count: 3 },
  },
};
/** What the shell's `Texts` will answer: the table, and the part line filled from `extra` as the renderer fills it. */
const source: SpokenSource = {
  lines: (ref, options) =>
    ref === PART_KEY ? [`Part ${options?.extra?.['page'] ?? '?'} of ${options?.extra?.['count'] ?? '?'}`] : (TABLE[ref] ?? []),
};
const ORIGINAL_KEYS = new Set(['room.rules']);

function element(tag: string, attrs: Readonly<Record<string, string>>): HTMLElement {
  const el = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, value);
  return el;
}

let speech: Speech | null = null;
let synth: FakeSynth | null = null;
let blocks: BlockReaders | null = null;

/** The screen's own root, and the speech wiring that follows a (re)start. */
function wire(next: Speech): void {
  speech?.dispose();
  blocks?.unbind();
  speech = next;
  const toggle = document.querySelector('ss-speak-toggle');
  const root = document.getElementById('ss-screen');
  if (toggle === null || root === null) throw new Error('fixture has no <ss-speak-toggle> or #ss-screen');
  toggle.control = next;
  blocks = bindBlockReaders(root, next);
}

/** Draws a plan as the renderer will: heading, the part line, then each node; a hidden reader after each text block. */
function draw(plan: ScreenPlan, lines: readonly string[]): HTMLElement[] {
  const out: HTMLElement[] = [];
  const first = lines[0] ?? '';
  out.push(element('ss-heading', { level: '1', text: first }));
  if (plan.page !== undefined) out.push(element('ss-text-block', { text: source.lines(PART_KEY, { extra: { page: plan.page.index + 1, count: plan.page.count } })[0] ?? '', 'data-ss-part': 'true' }));
  for (const node of plan.nodes) {
    if (node.c === 'ss-text-block' && node.text !== undefined) {
      const text = source.lines(node.text)[0] ?? '';
      out.push(
        element('ss-text-block', ORIGINAL_KEYS.has(node.text) ? { text, [ORIGINAL_ATTR]: 'true' } : { text }),
        element('ss-button', { label: 'Read aloud', variant: 'secondary', [BLOCK_READER_ATTR]: 'true', hidden: 'true' }),
      );
    } else if (node.c === 'ss-choice-list' && node.legend !== undefined) {
      out.push(element('ss-text-block', { text: source.lines(node.legend)[0] ?? '' }));
    } else if (node.c === 'ss-review') {
      for (const line of lines.slice(1)) out.push(element('ss-text-block', { text: line }));
    }
  }
  return out;
}

const need = <T>(value: T | null): T => {
  if (value === null) throw new Error('call ssSpeech.start() first');
  return value;
};

const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];
const summarise = (results: readonly axe.Result[]): string[] =>
  results.map((r) => `${r.id}: ${r.nodes.map((n) => String(n.target)).join(' | ')}`);

const fixture: SpeechFixture = {
  start({ family, voices, locale = 'en-IN', speechOn = false }) {
    document.documentElement.setAttribute('data-ss-mode', family);
    synth = new FakeSynth(voices === 'both' ? [EN_IN, HI_IN] : voices === 'none' ? [] : [voice('en-IN', { localService: false, default: true })]);
    wire(createSpeech({ synth, locale, family }));
    if (speechOn) need(speech).enable();
  },
  startReal({ family, locale }) {
    synth = null;
    document.documentElement.setAttribute('data-ss-mode', family);
    wire(createSpeech({ synth: browserSynth(window), locale, family }));
    fixture.show(1);
  },
  show(screen) {
    const s = need(speech);
    s.screenChanged();
    const root = document.getElementById('ss-screen');
    if (root === null) throw new Error('fixture has no #ss-screen');
    const lines = planUtterances(SCREENS[screen], source); // the h1 first, then the part line, then the facts
    root.replaceChildren(...draw(SCREENS[screen], lines));
    (root.querySelector('ss-heading') as HTMLElement | null)?.focus(); // focus goes to the new screen's h1 (flow.md §14)
    need(blocks).sync();
    s.speakScreen(lines);
  },
  beginAnswer() {
    need(speech).beginAnswer();
  },
  sentence(text) {
    need(speech).speakSentence(text, true);
  },
  setFamily(family) {
    document.documentElement.setAttribute('data-ss-mode', family);
    need(speech).setFamily(family);
  },
  setCopy(patch) {
    const next: Record<string, unknown> = { ...en };
    for (const [k, text] of Object.entries(patch)) next[k] = { text };
    setCatalogCopy(next);
  },
  enableFromCode() {
    need(speech).enable();
  },
  state: () => need(speech).state,
  spoken: () => need(synth).calls.map((c) => c.text),
  voiceLangs: () => need(synth).calls.map((c) => c.options.voice.lang),
  queue: () => need(synth).queue.map((c) => c.text),
  cancels: () => need(synth).cancels,
  async runAxe() {
    const results = await axe.run(document, { runOnly: { type: 'tag', values: AXE_TAGS } });
    return { violations: summarise(results.violations), incomplete: summarise(results.incomplete) };
  },
  async probeRealApi() {
    const real = browserSynth(window);
    if (real === null) return { present: false, voices: 0, local: 0, shapesOk: false, cancelled: null };
    const all = real.voices();
    const local = all.filter((v) => v.localService);
    const shapesOk = all.every((v) => typeof v.lang === 'string' && typeof v.localService === 'boolean' && typeof v.default === 'boolean');
    const first = local[0];
    if (first === undefined) return { present: true, voices: all.length, local: 0, shapesOk, cancelled: null };
    const outcome = await new Promise<'error' | 'end' | 'none'>((done) => {
      const timer = window.setTimeout(() => done('none'), 3000);
      const settle = (what: 'error' | 'end'): void => {
        window.clearTimeout(timer);
        done(what);
      };
      real.speak('Test', { voice: first, rate: 1, onEnd: () => settle('end'), onError: () => settle('error') });
      real.cancel();
    });
    return { present: true, voices: all.length, local: local.length, shapesOk, cancelled: outcome };
  },
};

window.ssSpeech = fixture;
