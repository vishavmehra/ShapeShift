// One-step teach-back (flow.md S-12 and S-12c, design-doc §13). Before an irreversible action the
// visitor is asked one question about the fact they are about to commit to ("How many nights are you
// booking?"). Right: the booking dialog follows. Wrong: the fact is shown again and the question is
// asked again. After `TEACHBACK_MAX_TRIES` wrong answers the fact is explained in plain words and the
// visitor goes on: it never blocks forever. Pure state, no DOM, no model (R2); the screen it asks for
// is built by `teachback-plan.ts` and shown by the shell through `TeachBackIO`.
import { TEACHBACK_MAX_TRIES } from '../config/thresholds';
import type { SpeechDefault } from '../steward/presets';
import type { BindingPath, CopyKey, StepId } from '../types';

/** The answer field of the teach-back screen. It is not a flow field, so no FlowStore event carries it. */
export const TEACHBACK_FIELD = 'teachback';

/** What a site says about its question, from its site spec (copy keys and one data path, never text). */
export interface TeachBackSpec {
  /** The review step the question comes after, and the irreversible action's dialog before. */
  readonly step: StepId;
  /** The question: "How many nights are you booking?". It holds no token. */
  readonly ask: CopyKey;
  /** After a wrong answer: the fact, with `⟦N1⟧` filled from `fact`. `againOne` is the singular. */
  readonly again: CopyKey;
  readonly againOne: CopyKey;
  /** After the last wrong answer: the plain explanation, same token. */
  readonly explain: CopyKey;
  readonly explainOne: CopyKey;
  /** Where the fact is in the data now, for example `$data.quote_stay.nights`: what the dialog will book. */
  readonly fact: BindingPath;
  /** The range the answer stepper offers; whole numbers. */
  readonly min: number;
  readonly max: number;
}

/** Which screen is up: the bare question, the question with the fact shown again, or the plain explanation. */
export type Round = 'ask' | 'again' | 'explain';

/**
 * Is the question asked? The preset's default (`on` for one-step, `optional` for calm, `off` for the rest)
 * can be switched by the visitor (U-03), but a preset that says `off` never asks: teach-back is a one-step feature.
 */
export const teachBackOn = (preset: SpeechDefault, visitor?: boolean): boolean => (preset === 'off' ? false : (visitor ?? preset === 'on'));

/** A whole number from what the stepper held, or null. A blank or odd answer is not an answer. */
export function parseAnswer(raw: unknown): number | null {
  const text = typeof raw === 'number' ? String(raw) : typeof raw === 'string' ? raw.trim() : '';
  if (!/^-?\d+$/.test(text)) return null;
  const n = Number(text);
  return Number.isSafeInteger(n) ? n : null;
}

export type Verdict =
  | { readonly kind: 'pass' }
  | { readonly kind: 'again' | 'explain'; /** Wrong answers so far, this one included. */ readonly wrong: number };

/** One answer judged. `wrong` is how many were wrong before it; a blank counts as wrong so the count always ends. */
export function gradeTeachBack(wrong: number, expected: number, raw: unknown, max: number = TEACHBACK_MAX_TRIES): Verdict {
  if (parseAnswer(raw) === expected) return { kind: 'pass' };
  const now = wrong + 1;
  return { kind: now >= max ? 'explain' : 'again', wrong: now };
}

/** What the controller needs from the shell: draw a round, and carry on to the booking dialog. */
export interface TeachBackIO {
  readonly show: (round: Round) => Promise<void>;
  /** Called once per `start`, only after a right answer or after the explanation. */
  readonly proceed: () => Promise<boolean>;
}

export interface TeachBack {
  /** Ask the question (the visitor pressed Book). */
  start(): Promise<void>;
  /** A tap on the teach-back screen (`values` as the page held them). False when nothing is being asked. */
  tap(values: Readonly<Record<string, string>> | undefined): Promise<boolean>;
  /** The screen up now, or null when nothing is being asked. */
  readonly round: Round | null;
}

export function createTeachBack(expected: number, io: TeachBackIO, max: number = TEACHBACK_MAX_TRIES): TeachBack {
  let round: Round | null = null;
  let wrong = 0;
  return {
    get round() {
      return round;
    },
    async start() {
      round = 'ask';
      wrong = 0;
      await io.show('ask');
    },
    async tap(values) {
      if (round === null) return false;
      if (round === 'explain') {
        round = null; // the explanation has been read: on to the dialog
        return io.proceed();
      }
      const verdict = gradeTeachBack(wrong, expected, values?.[TEACHBACK_FIELD], max);
      if (verdict.kind === 'pass') {
        round = null;
        return io.proceed();
      }
      wrong = verdict.wrong;
      round = verdict.kind;
      await io.show(verdict.kind);
      return true;
    },
  };
}
