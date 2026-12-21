// Shapes shared by the matcher and the confirm ladder. Types only. Everything here is plain data:
// the screen's labels go in, one decision comes out, and no transcript is ever kept in a state.
import type { PressIntent } from '../intent-bus';

/** A control whose press asks the runtime for a confirmation (D-34). Absent: pressing it changes nothing yet. */
export type Commit = 'write' | 'irreversible';

/**
 * One thing the visitor can do on the shown screen, as the shell reads it from the plan: its visible
 * label (already resolved copy, R4), the intent the bus uses to press it, and what pressing leads to.
 * The shell lists choice options in reading order, so the nth `choose` candidate is "the nth one".
 * Anything not in this list can never be the result of a match (PR-18).
 */
export interface Candidate {
  readonly label: string;
  readonly intent: PressIntent;
  readonly commit?: Commit;
}

/** The closed set of words that mean something without a control on screen. They are `OtherIntent`s of the bus. */
export interface Command {
  readonly kind: 'help' | 'repeat' | 'pause';
}

/** The copy keys voice can ask the shell to show (every string comes from the copy table, R12). */
export type PromptKey =
  | 'input.voice.ask'
  | 'input.voice.ask.which'
  | 'input.voice.none'
  | 'input.voice.confirm.prompt'
  /** A press the bus refused (busy or stale): nothing happened, say it again. */
  | 'input.voice.refused'
  /** The recognizer failed for a reason that is not the visitor's: try Talk again. */
  | 'input.voice.failed';

export type MatchResult =
  | { readonly kind: 'press'; readonly candidate: Candidate; readonly score: number }
  /** Close but not sure: ask "Did you mean ...?". */
  | { readonly kind: 'ask'; readonly candidate: Candidate; readonly score: number }
  /** Two candidates too close to tell apart: ask which. */
  | { readonly kind: 'ask-which'; readonly candidates: readonly [Candidate, Candidate] }
  /** A question, for the Concierge. The text is the visitor's own words, trimmed. */
  | { readonly kind: 'question'; readonly text: string }
  | { readonly kind: 'command'; readonly intent: Command }
  | { readonly kind: 'none' };

/** What the voice side tells the shell to do. The shell is the only thing that acts. */
export type Move =
  | { readonly do: 'ignore' }
  /** `bus.emit(candidate.intent, 'voice')`. For a commit candidate this only opens the runtime's dialog. */
  | { readonly do: 'press'; readonly candidate: Candidate }
  | { readonly do: 'say'; readonly text: string }
  | { readonly do: 'command'; readonly intent: Command }
  /** Show the copy key's text with `with` filling its placeholders in order. */
  | { readonly do: 'prompt'; readonly key: PromptKey; readonly with: readonly string[] }
  /** Answer the open dialog: click its accept button. Only ever after an explicit phrase. */
  | { readonly do: 'accept' }
  | { readonly do: 'decline' };
