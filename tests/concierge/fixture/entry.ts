/**
 * Test-only bundle entry (never shipped): registers the catalog, mounts the real Concierge with a FAKE turn, and
 * exposes window.ssConcierge so Playwright specs can drive a scripted model turn event by event. Nothing here calls a
 * model, and the page loads nothing from outside: the fake turn takes the place of packages/core/src/ports/turn-port.ts.
 */
import axe from 'axe-core';
import en from '../../../packages/core/src/copy/en.json';
import { registerCatalog } from '../../../packages/core/src/catalog/register';
import { defineSsLog } from '../../../packages/core/src/catalog/ss-log';
import { ANNOUNCE_MIN_GAP_MS, DATE_DEFAULT_WINDOW_DAYS } from '../../../packages/core/src/config/thresholds';
import { mountConcierge, type Concierge } from '../../../packages/core/src/concierge';
import { createCopyText } from '../../../packages/core/src/ports/dialog-presenters';
import type { RuntimeStreamEvent } from '../../../packages/core/src/ports/runtime-engine';
import type { TurnOutcome, TurnPort } from '../../../packages/core/src/ports/turn-port';
import { buildCopyTable } from '../../../packages/core/src/text/tables';
import type { CopyTableFile, SafeText } from '../../../packages/core/src/types';
import { GARDEN, glossary } from '../../../packages/core/test/concierge/fixtures';

registerCatalog({ announceMinGapMs: ANNOUNCE_MIN_GAP_MS, dateDefaultWindowDays: DATE_DEFAULT_WINDOW_DAYS });

export interface MountOptions {
  /** The pacing gap of the log. Default: the product's (ANNOUNCE_MIN_GAP_MS); a smaller one only to keep a long spec short. */
  readonly gapMs?: number;
  /** Use the page's own status region for notices (what the shell does). Default true; false removes it from the page. */
  readonly pageStatus?: boolean;
  /** The step ids a SUGGEST line may name. Default: none (no suggest wiring at all). */
  readonly suggest?: readonly string[];
  /** 'same' gives a link on this site, 'other' one on another origin, which must never show. */
  readonly dataLink?: 'same' | 'other';
  /** Wire `onSentence` and `onAnswerStart` (the seams the shell gives to speech output) to the spoken list. */
  readonly speak?: boolean;
  /** The site data a sentence may be checked against. Default: the Garden room. */
  readonly evidence?: readonly unknown[];
  /** Wire `stop` as the shell does: the turn that is running settles abandoned (the real port's `abandon()`). */
  readonly stop?: boolean;
}

export interface AxeSummary {
  readonly violations: readonly string[];
  readonly incomplete: readonly string[];
}

export interface Added {
  readonly at: number;
  readonly tag: string;
  readonly text: string;
  /** The id of the focused element when this landed ('' when none has an id). */
  readonly focusId: string;
}

export interface ConciergeFixture {
  mount(options?: MountOptions): void;
  /** Questions the Concierge sent to the turn, with the sly_data it passed. */
  readonly turns: { readonly text: string; readonly slyData: unknown }[];
  /** Everything the page status region was asked to show or clear, and when (performance.now()). */
  readonly status: (string | null)[];
  readonly statusAt: number[];
  readonly proposed: { readonly id: string; readonly gen: number }[];
  readonly accepted: string[];
  /** What `onSentence` was given, in order (when mounted with speak). */
  readonly spoken: string[];
  /** When `onAnswerStart` was called (performance.now()), and how many sentences were on the page at that moment. */
  readonly answerStarts: { readonly at: number; readonly sentences: number }[];
  /** Each `onAbandoned` the module reported: 'user' for a stop the visitor asked for, 'timeout' for a turn the port let go. */
  readonly abandoned: ('timeout' | 'user')[];
  /** Each call of `stop` (mounted with `stop`), and whether a turn was running to let go. */
  readonly stops: boolean[];
  /** The flow generation the shell would report (FlowState.gen). Default 7; a spec moves it to show the visitor moved on. */
  flowGen: number;
  /** Elements added to the log, in order, with the time each landed. */
  readonly added: Added[];
  /** performance.now() when screenChange() moved focus to the h1. */
  focusAt: number;
  say(text: string): void;
  /** The model's text arrives. */
  delta(text: string, visibility?: string): void;
  /** A tool finished; `data` is what its result preview shows, `kind` the runtime's name for the kind of tool. */
  tool(data: unknown, kind?: string): void;
  /** An error event on the stream. */
  error(type: 'turn.failed' | 'agent.failed', message: string): void;
  /** The turn ends. */
  finish(kind: 'completed' | 'failed' | 'abandoned', resultText?: string): void;
  /** The turn port's `onSlow` for the turn that is running: no first output after TURN_SLOW_MS. */
  slow(): void;
  /** The shell's screen change: put the new title in the h1, move focus there, then hush the log. */
  screenChange(title: string): void;
  setUnavailable(on: boolean): void;
  runAxe(): Promise<AxeSummary>;
}

declare global {
  interface Window {
    ssConcierge: ConciergeFixture;
  }
}

const SITE_KEYS = {
  'conv.suggest.review': { text: 'Review your booking' },
  'conv.suggest.rooms': { text: 'Choose a different room' },
  'conv.dataLink': { text: "The hotel's own room information" },
};
const built = buildCopyTable({ ...(en as unknown as CopyTableFile), ...SITE_KEYS } as unknown as CopyTableFile);
if (!built.ok) throw new Error(`fixture copy table: ${built.errors.map((e) => e.detail).join('; ')}`);
const copy = createCopyText(built.table, glossary, 'en-IN');

function element(selector: string): HTMLElement {
  const el = document.querySelector<HTMLElement>(selector);
  if (el === null) throw new Error(`fixture: ${selector} is missing`);
  return el;
}

// The fake turn is the port's FIFO: one turn runs at a time, the next starts when it ends. Events and `slow()` go to the
// one that is running, as they do on the real port (which also only calls onSlow for a turn that has started).
interface Queued {
  readonly handlers: { onEvent?: (event: RuntimeStreamEvent) => void; onSlow?: () => void };
  readonly settle: (o: TurnOutcome) => void;
}
const queue: Queued[] = [];
const turn: Pick<TurnPort, 'run'> = {
  run(text, options, handlers) {
    fixture.turns.push({ text, slyData: options?.slyData ?? null });
    return new Promise<TurnOutcome>((settle) => {
      queue.push({ handlers: handlers ?? {}, settle });
    });
  },
};
const send = (event: RuntimeStreamEvent): void => queue[0]?.handlers.onEvent?.(event);

let concierge: Concierge | null = null;
const fixture: ConciergeFixture = {
  turns: [],
  status: [],
  statusAt: [],
  proposed: [],
  accepted: [],
  spoken: [],
  answerStarts: [],
  abandoned: [],
  stops: [],
  flowGen: 7,
  added: [],
  focusAt: Number.NaN,
  mount(o = {}) {
    defineSsLog(o.gapMs ?? ANNOUNCE_MIN_GAP_MS);
    const pageStatus = element('#page-status') as HTMLElement & { clear(): void };
    if (o.pageStatus === false) pageStatus.remove();
    const linkLabel = copy('conv.dataLink') as SafeText;
    concierge = mountConcierge({
      host: element('#concierge-host'),
      turn,
      copy,
      glossary,
      locale: 'en-IN',
      evidence: () => o.evidence ?? [GARDEN],
      currency: 'INR',
      context: () => ({ step: 'choose-room' }),
      onAbandoned: (reason: 'timeout' | 'user') => void fixture.abandoned.push(reason),
      ...(o.stop === true
        ? {
            stop: () => {
              const running = queue.shift();
              fixture.stops.push(running !== undefined);
              running?.settle({ status: 'abandoned' });
              return running !== undefined;
            },
          }
        : {}),
      ...(o.speak === true
        ? {
            onSentence: (text: SafeText) => void fixture.spoken.push(text),
            onAnswerStart: () => {
              fixture.answerStarts.push({ at: performance.now(), sentences: fixture.spoken.length });
            },
          }
        : {}),
      ...(o.pageStatus === false
        ? {}
        : {
            status: (text: SafeText | null) => {
              fixture.status.push(text);
              fixture.statusAt.push(performance.now());
              if (text === null) pageStatus.clear();
              else pageStatus.setAttribute('message', text);
            },
          }),
      ...(o.suggest === undefined
        ? {}
        : {
            suggest: {
              allowed: () => o.suggest ?? [],
              gen: () => fixture.flowGen,
              propose: (id: string, gen: number) => void fixture.proposed.push({ id, gen }),
              accept: (id: string) => void fixture.accepted.push(id),
            },
          }),
      ...(o.dataLink === undefined
        ? {}
        : { dataLink: { href: o.dataLink === 'same' ? './rooms.html' : 'https://example.org/rooms', label: linkLabel } }),
    });
    new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (node instanceof HTMLElement) fixture.added.push({ at: performance.now(), tag: node.tagName.toLowerCase(), text: node.textContent ?? '', focusId: document.activeElement?.id ?? '' });
        }
      }
    }).observe(element('section[role="log"]'), { childList: true, subtree: true });
  },
  say: (text) => concierge?.say(text),
  delta: (delta, visibility = 'user') => send({ type: 'agent.output.delta', visibility, delta } as RuntimeStreamEvent),
  tool: (data, kind = 'website') => send({ type: 'tool.completed', tool: { name: 'website_get_room_details', kind }, resultPreview: JSON.stringify(data) } as unknown as RuntimeStreamEvent),
  error: (type, error) => send({ type, error } as RuntimeStreamEvent),
  finish(kind, resultText) {
    const done = queue.shift();
    if (done === undefined) return;
    if (kind === 'completed') done.settle({ status: 'completed', result: resultText === undefined ? {} : { text: resultText } });
    else done.settle({ status: kind });
  },
  slow: () => queue[0]?.handlers.onSlow?.(),
  screenChange(title) {
    const h1 = element('#screen-title');
    h1.textContent = title;
    h1.focus();
    fixture.focusAt = performance.now();
    concierge?.screenChanged(); // right after the focus move, in the same task: the gap runs from the focus
  },
  setUnavailable: (on) => concierge?.setUnavailable(on),
  async runAxe() {
    const results = await axe.run(document, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] },
    });
    const summarise = (rs: readonly axe.Result[]): string[] => rs.map((r) => `${r.id}: ${r.nodes.map((n) => String(n.target)).join(' | ')}`);
    return { violations: summarise(results.violations), incomplete: summarise(results.incomplete) };
  },
};

window.ssConcierge = fixture;
