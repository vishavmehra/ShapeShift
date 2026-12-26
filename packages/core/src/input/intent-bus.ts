// The one door for every way of pressing a screen: keyboard, voice, head, switch, touch. Pure and
// synchronous: no DOM, no timers, no network, and no model (R2). Nothing in input/ may ask one to
// decide a tap; the FlowStore does, and the bus only checks that the press is still meant.
//
//   emit(intent, via)   what the visitor MEANT ("the second one", "back"). The real control is pressed
//                       through `Targets`, so the catalog's own events make the Tap, exactly as for a
//                       pointer (shell/intents.ts), and the Tap comes back through submit().
//   submit(tap, fresh)  every Tap, from any source, is checked once, here:
//                       - stale: the screen it came from is no longer the current one. A second press
//                         between a tap and the next screen would act on a screen the visitor has not
//                         seen. `fresh` is `ScreenIO.isCurrent`.
//                       - busy: an earlier Tap is still being answered. "Answered" is the sink's promise
//                         settling; for a write or irreversible action that is the runtime's
//                         confirmation plus the receipt, so a second one can never start before the
//                         first one's confirm has resolved (R3, D-34).
//                       - repeat: the visitor has set an anti-double-strike window (an ability setting, accessibility.md 8E,
//                         T-186) and a Tap came sooner than that after the last delivered one. A tremor can land the
//                         same press twice, and the second lands on the NEXT screen, which is current, so the stale check
//                         cannot see it. Off unless the shell hands in both the setting and a clock.
//                       A refused Tap is dropped, never queued: a queued press would replay later on a
//                       screen the visitor did not mean, and an unknown outcome is never retried (R3).
// The modality of a Tap (`via`) is only a label for the flow log. It never changes what a Tap does.
import type { Tap } from '../shell/surface';
import type { InputModality } from '../types';

/** Intents that press something on the shown screen. */
export type PressIntent =
  | { readonly kind: 'activate' | 'back' | 'more' }
  | { readonly kind: 'choose'; readonly n: number };

/** Intents that are not a press: a cursor move, speech output, help, pause, or free speech for the Concierge. */
export type OtherIntent =
  | { readonly kind: 'next' | 'previous' | 'repeat' | 'help' | 'pause' }
  | { readonly kind: 'say'; readonly text: string };

/** What a visitor can mean in any modality (technical-doc §4.3). */
export type Intent = PressIntent | OtherIntent;

/** Presses one control: for the DOM, a click on the real control. */
export type Press = () => void;

/** What the shown screen offers right now. Read again on every call: the screen changes under it. */
export interface Targets {
  /** The control `activate` presses: the one holding focus, else the screen's primary button. */
  activate(): Press | undefined;
  back(): Press | undefined;
  /** The next part of a split step. */
  more(): Press | undefined;
  /** The nth option on the screen, counting from 1. */
  choice(n: number): Press | undefined;
}

export type Refusal = 'stale' | 'busy' | 'repeat';

export type Submitted =
  | { readonly ok: true; /** Settles when the sink answered; true means it changed something. */ readonly done: Promise<boolean> }
  | { readonly ok: false; readonly reason: Refusal };

export type Emitted =
  | { readonly ok: true; /** Whether a Tap reached the sink (a radio that was only selected makes none). */ readonly tap: boolean }
  | { readonly ok: false; readonly reason: Refusal | 'no-target' | 'unsupported' };

export interface IntentBusDeps {
  /** The shell's tap handler. It must settle when the action the Tap led to has settled (confirm, receipt). */
  readonly sink: (tap: Tap) => Promise<boolean>;
  readonly targets?: Targets;
  /** Intents that are not a press. The text of `say` goes only here, to a port that asks consent first. */
  readonly other?: (intent: OtherIntent, via: InputModality) => void;
  /**
   * The anti-double-strike window in ms, from the visitor's ability setting (D-115 "Revisit when"): a Tap sooner than this after
   * the last delivered one is dropped, never queued. Read on every Tap, so a change applies at once. Zero, a value that is not a
   * positive finite number, a getter that throws, or no `now`: off, which is the default. The caller clamps it to the documented range.
   */
  readonly strikeGapMs?: () => number;
  /** A monotonic clock in ms (`performance.now`). The bus has none of its own, so without it the window is off. */
  readonly now?: () => number;
}

export interface IntentBus {
  emit(intent: Intent, via: InputModality): Emitted;
  /** Checks one Tap and, if it is allowed, hands it to the sink with its modality filled in. */
  submit(tap: Tap, fresh?: () => boolean): Submitted;
  /** Records what the visitor used last, for Taps that carry no `via` of their own. */
  note(via: InputModality): void;
}

const isPress = (i: Intent): i is PressIntent =>
  i.kind === 'activate' || i.kind === 'back' || i.kind === 'more' || i.kind === 'choose';

export function createIntentBus(d: IntentBusDeps): IntentBus {
  let inflight = false;
  let delivered = 0;
  let modality: InputModality = 'touch'; // the shell's default for a Tap with no `via`
  let lastRefusal: Refusal | undefined;
  let lastAt: number | undefined; // when the last Tap was delivered; a number only, never what it was

  function refuse(reason: Refusal): Submitted {
    lastRefusal = reason;
    return { ok: false, reason };
  }

  /** The clock reading for this Tap, or undefined when there is no usable clock. */
  function clock(): number | undefined {
    try {
      const t = d.now?.();
      return typeof t === 'number' && Number.isFinite(t) ? t : undefined;
    } catch {
      return undefined;
    }
  }

  /** A Tap inside the visitor's window after the last delivered one. A clock that went backwards is not "soon". */
  function struckTwice(at: number | undefined): boolean {
    if (at === undefined || lastAt === undefined) return false;
    let gap: number | undefined;
    try {
      gap = d.strikeGapMs?.();
    } catch {
      return false; // a setting that cannot be read is no setting: the press goes through
    }
    if (typeof gap !== 'number' || !Number.isFinite(gap) || gap <= 0) return false;
    const since = at - lastAt;
    return since >= 0 && since < gap;
  }

  function submit(tap: Tap, fresh?: () => boolean): Submitted {
    if (fresh !== undefined && !fresh()) return refuse('stale');
    if (inflight) return refuse('busy');
    const at = clock();
    if (struckTwice(at)) return refuse('repeat');
    lastAt = at;
    inflight = true;
    delivered += 1;
    const release = (): void => {
      inflight = false;
    };
    try {
      // `finally` passes a rejection on to the caller, so a failing action is never swallowed here.
      const done = d.sink(tap.via === undefined ? { ...tap, via: modality } : tap).finally(release);
      return { ok: true, done };
    } catch (e) {
      release(); // a sink that throws must not leave the door shut
      throw e;
    }
  }

  function press(intent: PressIntent): Press | undefined {
    const t = d.targets;
    if (t === undefined) return undefined;
    switch (intent.kind) {
      case 'activate':
        return t.activate();
      case 'back':
        return t.back();
      case 'more':
        return t.more();
      case 'choose':
        return Number.isInteger(intent.n) && intent.n >= 1 ? t.choice(intent.n) : undefined;
    }
  }

  function emit(intent: Intent, via: InputModality): Emitted {
    if (!isPress(intent)) {
      if (d.other === undefined) return { ok: false, reason: 'unsupported' };
      d.other(intent, via);
      return { ok: true, tap: false };
    }
    const pressIt = press(intent);
    if (pressIt === undefined) return { ok: false, reason: 'no-target' };
    const before = delivered;
    const earlier = modality;
    lastRefusal = undefined;
    modality = via; // the press runs synchronously, so a Tap made by it carries this modality
    try {
      pressIt();
    } finally {
      modality = earlier;
    }
    if (delivered > before) return { ok: true, tap: true };
    return lastRefusal === undefined ? { ok: true, tap: false } : { ok: false, reason: lastRefusal };
  }

  return {
    emit,
    submit,
    note(via) {
      modality = via;
    },
  };
}
