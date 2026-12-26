// The Concierge in the shaped UI: the visitor asks, the turn port runs the model, and each answer sentence is
// checked against what the tools and the site said before it can reach the log (S-20, prompts §3, security TB-1).
// BROWSER ONLY. This module owns no runtime object: it is given the turn port's public API (`run`, `generation`),
// so the shell wires it and ports/ stays the only code that touches the runtime. The text of a question goes
// to `turn.run` and nowhere else: it is not stored, logged or put in a span (R6).
//
// Wiring (scratchpad/integration/b2/shell-hook.txt):
//   const concierge = mountConcierge({ host, turn, copy, glossary, locale, ... });
//   intent bus `other`: { kind: 'say' } -> concierge.say(intent.text)
//   suggest.gen: the flow's generation (FlowState.gen); read when the question is sent, handed back to `propose`
//   speech: onAnswerStart -> speech.beginAnswer(), onSentence -> speech.speakSentence(text, true)
//   every screen change, right after focus has moved to the h1, in the same task: concierge.screenChanged()
//   tier T-no-models on or off:  concierge.setUnavailable(true | false)
import type { TurnPort } from '../ports/turn-port';
import type { CopyText } from '../ports/dialog-presenters';
import type { Bag } from '../ports/runtime-engine';
import type { Glossary, SafeText } from '../types';
import { visible } from '../text/visible';
import {
  CONCIERGE_EVIDENCE_MAX_NODES,
  CONCIERGE_MAX_SENTENCES,
  CONCIERGE_QUESTION_MAX_CHARS,
} from '../config/thresholds';
import { createAnswer } from './answer';
import { createPanel, limitField } from './panel';
import { createView, type DataLink } from './render';

/** The two notices while a question has no sentence yet: the state at once, then the single slow notice. */
type WaitNotice = 'status.working' | 'conv.thinking';

export interface ConciergeDeps {
  /** Where the panel goes. The page's catalog must be registered already. */
  readonly host: HTMLElement;
  /**
   * The turn port's public API; the module needs nothing else of it. The slow notice ("still thinking") is the port's
   * own `onSlow`, after TURN_SLOW_MS; this module owns no timer for it. Stale stream events are dropped by the port.
   */
  readonly turn: Pick<TurnPort, 'run'>;
  readonly copy: CopyText;
  readonly glossary: Glossary;
  readonly locale: string;
  /** Non-personal step context for the model (sly_data): the step, its title and option names. Never the profile. */
  readonly context?: () => Bag;
  /** Site data and full tool results the shell holds; a sentence may use only what is in here or in a tool preview. */
  readonly evidence?: () => readonly unknown[];
  /** The site's currency: a price the data gives without one is read as this. */
  readonly currency?: string;
  readonly suggest?: {
    /** Step ids a SUGGEST line may name: the flow graph's `suggestable`. */
    readonly allowed: () => readonly string[];
    /** The flow's current generation (FlowState.gen). Read once, when the question is sent, and handed back to `propose`. */
    readonly gen: () => number;
    /**
     * Called when a suggestion is shown (a ConciergeProposed event). `gen` is FlowState.gen as it was when this turn
     * started, so the reducer drops the proposal when the visitor has moved on. It is not the turn port's generation.
     */
    readonly propose: (stepId: string, gen: number) => void;
    /** The visitor pressed the suggestion. Nothing else ever acts on it. */
    readonly accept: (stepId: string) => void;
  };
  /** The page's one polite status region (`Surface.status`). Left out, the panel has its own. */
  readonly status?: (text: SafeText | null) => void;
  /** Shown once after a sentence was not shown: the site's own information. Same site only. */
  readonly dataLink?: DataLink;
  /**
   * Called with each sentence that passed the check, as it goes to the log (never a failed one, never the question).
   * The shell passes the speech output's `speakSentence` here when the visitor has turned speech on, so this module
   * never reaches into output/ (decision with B5). It is an extra way to hear the log, not a second live region.
   */
  readonly onSentence?: (text: SafeText) => void;
  /**
   * Called once when a question has been accepted and its answer log opened, before anything is spoken (B5: the shell
   * passes `() => speech.beginAnswer()`, so the old speech stops and Repeat points at this answer). Not called for an
   * empty question, which never reaches the log.
   */
  readonly onAnswerStart?: () => void;
  /**
   * Lets the running turn go, as the visitor asked (Esc in the panel, or `stop()`): the shell passes the turn port's
   * `abandon('user')`. True when a turn was running and was let go. Left out, Esc does nothing.
   */
  readonly stop?: () => boolean;
  /**
   * A question's turn ended abandoned: 'user' when the visitor stopped it, 'timeout' when the port let a silent peer go.
   * Called once per turn; the shell records it as a `TurnAbandoned` event so a late suggestion is dropped (D-171).
   */
  readonly onAbandoned?: (reason: 'timeout' | 'user') => void;
}

export interface Concierge {
  /** The say handler: a typed or spoken question. */
  say(question: string): void;
  /**
   * The screen has changed: hold announcements for the gap so focus on the new h1 is heard first. Call it right after
   * focus moves to the h1, in the same task (the gap is then measured from the focus, however long the move took).
   */
  screenChanged(): void;
  /** Tier T-no-models: say so, and answer questions with the same notice without calling a model. */
  setUnavailable(on: boolean): void;
  /** The visitor moved on or pressed Esc: let the running turn go. No notice: the visitor asked for it. */
  stop(): void;
  focus(): void;
  destroy(): void;
}

export function mountConcierge(deps: ConciergeDeps): Concierge {
  const panel = createPanel({
    copy: deps.copy,
    maxChars: CONCIERGE_QUESTION_MAX_CHARS,
    pageHasStatus: deps.status !== undefined,
    onAsk: (question) => ask(question),
  });
  deps.host.append(panel.root);
  limitField(panel.root, CONCIERGE_QUESTION_MAX_CHARS);

  let unavailable = false;
  let spoken = false; // the page status holds one of our notices
  const waits = new Set<symbol>(); // questions with no sentence yet, one token each
  let running = 0; // questions sent and not yet ended
  let stopped = false; // the visitor asked to stop the turn that is running
  let pending: ReturnType<typeof setTimeout> | null = null; // the one notice waiting behind a quiet window

  function say(key: string): void {
    const text = deps.copy(key);
    if (text === undefined) return;
    panel.notice(text);
    deps.status?.(text);
    spoken = true;
  }
  function clearNotice(): void {
    panel.notice(null);
    if (spoken) deps.status?.(null);
    spoken = false;
  }
  /**
   * A notice for the wait. It carries no threshold of its own: it shows now, or, when the log is inside a quiet window
   * or its pacing gap (a screen change, the question heading just added), right behind it, so two announcements never
   * land together. The window is read again when the timer fires: a screen change can come after it was set. Only the
   * newest notice waits: "still thinking" takes the place of a busy state that has not been shown yet.
   */
  function notify(key: WaitNotice, waiting: () => boolean): void {
    if (pending !== null) clearTimeout(pending);
    const fire = (): void => {
      pending = null;
      if (!waiting() || unavailable) return; // a sentence came, the turn ended, or questions are off
      const wait = panel.log.waitMs;
      if (wait <= 0) return say(key);
      pending = setTimeout(fire, wait);
    };
    fire();
  }

  function stop(): void {
    if (running === 0 || stopped || deps.stop === undefined) return;
    stopped = deps.stop();
  }
  panel.root.addEventListener('keydown', (e) => e.key === 'Escape' && stop());

  function ask(raw: string): void {
    const question = [...visible(raw).trim()].slice(0, CONCIERGE_QUESTION_MAX_CHARS).join('');
    if (question === '') return;
    const article = panel.log.open(question);
    deps.onAnswerStart?.(); // a new answer begins: the shell stops the old speech here, before any sentence is spoken
    const flowGen = deps.suggest?.gen() ?? 0; // the flow's generation as this turn starts (shell-hook.txt item 6)
    const view = createView({
      log: panel.log,
      article,
      copy: deps.copy,
      maxSentences: CONCIERGE_MAX_SENTENCES,
      suggest:
        deps.suggest === undefined
          ? undefined
          : {
              propose: (id) => deps.suggest?.propose(id, flowGen),
              accept: (id) => deps.suggest?.accept(id),
            },
      dataLink: deps.dataLink,
      onSentence: deps.onSentence,
    });
    if (unavailable) return view.note('conv.unavailable');

    const answer = createAnswer({
      glossary: deps.glossary,
      locale: deps.locale,
      evidence: deps.evidence ?? (() => []),
      currency: deps.currency,
      maxEvidenceNodes: CONCIERGE_EVIDENCE_MAX_NODES,
      allowed: deps.suggest?.allowed ?? (() => []),
    });
    const token = Symbol('question');
    const waiting = (): boolean => waits.has(token);
    waits.add(token);
    running += 1;
    const stopWaiting = (): void => {
      if (!waits.delete(token) || unavailable) return; // already stopped, or the unavailable notice must stay
      clearNotice();
      // A question sent behind this one is still waiting: the page is still busy.
      if (waits.size > 0) notify('status.working', () => waits.size > 0);
    };
    const show = (pieces: ReturnType<typeof answer.push>): void => {
      if (pieces.length > 0) stopWaiting();
      for (const piece of pieces) view.piece(piece);
    };
    notify('status.working', waiting); // the busy state on send; "still thinking" is the port's onSlow below
    deps.turn
      .run(question, deps.context === undefined ? {} : { slyData: deps.context() }, {
        onEvent: (event) => show(answer.push(event)),
        onSlow: () => notify('conv.thinking', waiting),
      })
      .then((outcome) => {
        stopWaiting();
        const byVisitor = stopped && outcome.status === 'abandoned';
        stopped = false;
        if (outcome.status === 'completed') {
          show(answer.finish(outcome.result));
          if (!answer.spoke) view.note('conv.noAnswer');
        } else if (outcome.status === 'abandoned') {
          deps.onAbandoned?.(byVisitor ? 'user' : 'timeout');
          if (!byVisitor) view.note('conv.unavailable');
        } else {
          view.note(answer.busy ? 'conv.busy' : 'conv.unavailable');
        }
      })
      .catch(() => {
        stopWaiting();
        view.note('conv.unavailable');
      })
      .finally(() => void (running -= 1));
  }

  return {
    say: ask,
    stop,
    screenChanged: () => panel.log.hush(),
    setUnavailable(on) {
      unavailable = on;
      if (on) say('conv.unavailable');
      else clearNotice();
    },
    focus: () => panel.focus(),
    destroy() {
      if (pending !== null) clearTimeout(pending);
      pending = null;
      waits.clear();
      clearNotice();
      panel.root.remove();
    },
  };
}
