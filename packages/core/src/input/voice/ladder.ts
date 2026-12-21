// The confirm ladder, as pure state (flow.md S-12 and S-22, constraints §16, IB-04). One rung per
// utterance, and the rungs are separate events, so one utterance can never climb two:
//
//   idle        heard -> match the screen. Sure: `press`. Unsure or two close: `ask` (state: asking).
//               Question: `say` (the Concierge). Nothing close: a gentle "did not catch that".
//   asking      "Did you mean X?" The next whole utterance "yes" presses X; "no" lets it go; naming the
//               choice presses it; anything else drops the question and is read as a new utterance.
//   confirming  the runtime's dialog is open (the port says so, `dialog` event; no utterance can open
//               it). Only here can voice answer it, and only with the dialog's own visible accept
//               label or an extra explicit phrase, said as the WHOLE utterance. A bare "yes", or "yes
//               go ahead" buried in a longer sentence, only repeats how to confirm. Any stop word
//               ("no", "wait", "back", "not") anywhere declines, and decline beats accept.
//
// So voice may press an irreversible button (that only opens the runtime's dialog, which is the
// confirmation) but can never complete it in the same breath: the press and the accept come from two
// different utterances, the accept only after the port reported the dialog open (PR-18).
// An utterance is used once: ids must rise, so a replayed or repeated transcript cannot confirm.
// Heard while the device was speaking counts for nothing: it may be our own voice reading the dialog.
// No transcript is kept in the state; `say` carries the visitor's words out, once, to the Concierge port.
import type { Lexicon, Phrases } from './lexicon';
import { DEFAULT_MATCH, matchUtterance, type MatchConfig } from './match';
import { sameTokens, tokens } from './text';
import type { Candidate, Move } from './types';

export interface Utterance {
  /** Rises with every finished utterance. An id that does not rise is a replay and is ignored. */
  readonly id: number;
  readonly text: string;
  /** The device was speaking while this was heard. */
  readonly overSpeech?: boolean;
}

/** The dialog the runtime is showing, as the visitor reads it: the visible labels of its two buttons. */
export interface DialogView {
  readonly accept: string;
  readonly decline: string;
}

export type LadderState =
  | { readonly mode: 'idle'; readonly lastId: number }
  | { readonly mode: 'asking'; readonly lastId: number; readonly asked: readonly Candidate[] }
  | { readonly mode: 'confirming'; readonly lastId: number; readonly dialog: DialogView };

export type LadderEvent =
  | { readonly type: 'heard'; readonly utterance: Utterance; readonly screen: readonly Candidate[] }
  /** From the port: a runtime dialog opened, or closed (`null`) by any means. */
  | { readonly type: 'dialog'; readonly dialog: DialogView | null };

export interface LadderEnv {
  readonly lexicon: Lexicon;
  readonly config?: MatchConfig;
}

export interface LadderStep {
  readonly state: LadderState;
  readonly move: Move;
}

export const START: LadderState = { mode: 'idle', lastId: Number.NEGATIVE_INFINITY };

const IGNORE: Move = { do: 'ignore' };
const idle = (lastId: number): LadderState => ({ mode: 'idle', lastId });
const has = (phrases: Phrases, toks: readonly string[]): boolean => phrases.some((p) => sameTokens(p, toks));

/** The same control on a later screen: label and what pressing it means. */
const sameCandidate = (a: Candidate, b: Candidate): boolean =>
  a.label === b.label &&
  a.intent.kind === b.intent.kind &&
  (!('n' in a.intent) || ('n' in b.intent && a.intent.n === b.intent.n));

function containsRun(toks: readonly string[], run: readonly string[]): boolean {
  if (run.length === 0) return false;
  for (let i = 0; i + run.length <= toks.length; i++) if (sameTokens(toks.slice(i, i + run.length), run)) return true;
  return false;
}

function confirming(env: LadderEnv, dialog: DialogView, id: number, text: string): LadderStep {
  const cfg = env.config ?? DEFAULT_MATCH;
  const toks = text.length > cfg.maxChars ? [] : tokens(text);
  const next = idle(id);
  const stop = toks.some((t) => env.lexicon.stop.has(t)) || containsRun(toks, tokens(dialog.decline));
  if (stop) return { state: next, move: { do: 'decline' } };
  const explicit = sameTokens(toks, tokens(dialog.accept)) || has(env.lexicon.confirm, toks);
  if (toks.length > 0 && explicit) return { state: next, move: { do: 'accept' } };
  return { state: { mode: 'confirming', lastId: id, dialog }, move: { do: 'prompt', key: 'input.voice.confirm.prompt', with: [dialog.accept] } };
}

function fresh(env: LadderEnv, id: number, text: string, screen: readonly Candidate[]): LadderStep {
  const r = matchUtterance(text, screen, env.lexicon, env.config);
  const next = idle(id);
  switch (r.kind) {
    case 'press':
      return { state: next, move: { do: 'press', candidate: r.candidate } };
    case 'ask':
      return {
        state: { mode: 'asking', lastId: id, asked: [r.candidate] },
        move: { do: 'prompt', key: 'input.voice.ask', with: [r.candidate.label] },
      };
    case 'ask-which':
      return {
        state: { mode: 'asking', lastId: id, asked: r.candidates },
        move: { do: 'prompt', key: 'input.voice.ask.which', with: r.candidates.map((c) => c.label) },
      };
    case 'question':
      return { state: next, move: { do: 'say', text: r.text } };
    case 'command':
      return { state: next, move: { do: 'command', intent: r.intent } };
    case 'none':
      return { state: next, move: { do: 'prompt', key: 'input.voice.none', with: [] } };
  }
}

function asking(env: LadderEnv, asked: readonly Candidate[], id: number, text: string, screen: readonly Candidate[]): LadderStep {
  const toks = tokens(text);
  // The question is only about controls that are still on screen; the press is of the current ones.
  const still = asked.flatMap((a) => screen.find((c) => sameCandidate(c, a)) ?? []);
  if (still.length === 0) return fresh(env, id, text, screen);
  if (has(env.lexicon.no, toks)) return { state: idle(id), move: IGNORE };
  if (has(env.lexicon.yes, toks)) {
    const [only] = still;
    if (still.length === 1 && only !== undefined) return { state: idle(id), move: { do: 'press', candidate: only } };
    // "Yes" does not say which of two.
    return { state: { mode: 'asking', lastId: id, asked: still }, move: { do: 'prompt', key: 'input.voice.ask.which', with: still.map((c) => c.label) } };
  }
  const named = matchUtterance(text, still, env.lexicon, env.config);
  if (named.kind === 'press') return { state: idle(id), move: { do: 'press', candidate: named.candidate } };
  return fresh(env, id, text, screen);
}

/** One event in, the next state and the one thing the shell should do. Pure and total. */
export function ladderStep(env: LadderEnv, state: LadderState, event: LadderEvent): LadderStep {
  if (event.type === 'dialog') {
    const next: LadderState = event.dialog === null ? idle(state.lastId) : { mode: 'confirming', lastId: state.lastId, dialog: event.dialog };
    return { state: next, move: IGNORE };
  }
  const { id, text, overSpeech } = event.utterance;
  if (!(id > state.lastId)) return { state, move: IGNORE }; // a replay, or not a number
  if (overSpeech === true) return { state: { ...state, lastId: id }, move: IGNORE };
  if (state.mode === 'confirming') return confirming(env, state.dialog, id, text);
  if (state.mode === 'asking') return asking(env, state.asked, id, text, event.screen);
  return fresh(env, id, text, event.screen);
}
