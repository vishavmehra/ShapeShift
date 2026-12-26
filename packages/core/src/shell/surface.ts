// The seam between Site mode's shell and the screen side. Types only.
//   - `Surface` draws one checked plan into the render root (`shell/dom-surface.ts`: compile/render,
//     the sandbox audit, compile/commit), moves focus to its h1 (flow.md §14) and keeps one polite
//     status region. The shell tests use a fake.
//   - `ScreenSource` turns one flow step into checked plans (`shell/screens.ts`, every kind).
import type { Spans } from '../obs/spans';
import type { CopyText } from '../ports/dialog-presenters';
import type { DataStore } from '../data/store';
import type { AuditRecord, CatalogHash, CopyKey, Derived, FlowStep, InputModality, IsoTimestamp, JsonValue, SafeText, ScreenPlan, SsError, StepId, VaultReader, VaultRef } from '../types';
import type { FlowState } from '../flow/state';
import type { Round } from '../flow/teachback';
import type { HoldSpec } from '../layout/spec';
import type { Chrome } from '../compile/render/chrome';
import type { SpokenSource } from '../output/plan-text';
import type { FieldError } from './errors';
import type { StayDetails } from './room-details';
import type { Skeleton } from './skeleton';

/** What a tap carries: the binding of the control and the values of the fields on the page. */
export interface Tap {
  /** For example `$flow.continue`, `$flow.choose` or `$flow.hold_room`. */
  readonly action: string;
  /** Field name to value: typed text, a chosen option id, a stepper number. */
  readonly values?: Readonly<Record<string, string | number>>;
  /** For `$flow.change`: the id of the review group, which is the id of the step that owns it (D-75). For a `$flow.choose` with no field (a peer's card, D-149): the option id. */
  readonly arg?: string;
  /** How the visitor tapped; default `touch`. */
  readonly via?: InputModality;
}

/** How the I5 gate let a screen through: a signed record that verified, or the live audit. `ts` is the signed record's own time. No page content. */
export interface GateEvidence {
  readonly via: 'signature' | 'live';
  readonly catalogHash: CatalogHash;
  readonly ts?: IsoTimestamp;
  /** The shipped signed record that passed the gate (via 'signature' only). `ShapeShift.debug.currentAuditRecord` reads it (T-701). Hashes and signature only. */
  readonly record?: AuditRecord;
}

/** What a committed screen hands to extensions: the plan and its words as drawn (extensions.ts). No values the visitor typed. */
export interface Committed {
  readonly plan: ScreenPlan;
  readonly source: SpokenSource;
  readonly gate?: GateEvidence;
}

export interface ScreenIO {
  /** Copy key (and values for its placeholders) to SafeText: the only text a screen may show (I4). */
  readonly text: CopyText;
  /** For `$data.*` bindings. */
  readonly data: DataStore;
  /** For `$vault.*` review lines: read at render time, on this device, never kept in a plan, span or log (D-111, R6). */
  readonly vault: VaultReader;
  /** The visitor's presentation now: locale, direction and the smallest target the audit enforces. */
  readonly derived: Derived;
  /** Prefer the `.plain` copy variants (the simple modes). */
  readonly plain: boolean;
  /** Answers so far; personal ones are `{ $vault }` pointers, never values. */
  readonly answers: Readonly<Record<string, JsonValue | VaultRef>>;
  /** True while no newer event has been accepted: a renderer commits only then (screen transaction). */
  readonly isCurrent: () => boolean;
  /** After a refused press: the messages for the fields that need an answer. The screen carries an error summary (D-129). */
  readonly errors?: readonly FieldError[];
  /**
   * This screen replaces the same page of the same step (a hold extended, a refused press): carry what the visitor
   * typed into it, and put focus on the control bound to this action (`extend`), not on the h1 (D-117, D-145b).
   */
  readonly redraw?: { readonly focusAction?: string };
  /** The lines and controls the shell adds around the plan: "Step n of m", Undo, the Help footer (chrome.ts). Absent: none. */
  readonly chrome?: Chrome;
  /** Called once when this screen is committed and its h1 has focus, in the same task as the focus move. Never for a screen that failed. */
  readonly committed?: (shown: Committed) => void;
  /** Resolves true when the tap changed something. A page `Next` is handled by the shell too. */
  onTap(tap: Tap): Promise<boolean>;
}

/** The part of the render root the shell touches: tokens and the mode attribute. */
export interface RenderRoot {
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  readonly style: { setProperty(name: string, value: string): void; removeProperty?(name: string): unknown };
}

export interface Surface {
  readonly root: RenderRoot;
  /**
   * The page's own root element (`<html>`), an ancestor of the render root, of the control strips and of the site's own panels. The mode's look
   * (mode, motion, theme, target size, text scale; never a profile value) is written here too, so what sits outside `#ss-root` follows the
   * visitor's mode (T-721, T-768). `showOriginal()` clears it. Absent (a test surface): nothing is written.
   */
  readonly page?: RenderRoot;
  /** Render, audit and commit one plan; focus moves to its h1. Rejects: the shell fails open. */
  show(plan: ScreenPlan, io: ScreenIO): Promise<void>;
  /** The single polite status line; `null` clears it. */
  status(text: SafeText | null): void;
  /** The trace spans the ports made: the I5 gate emits one `ss.audit` per screen (T-442; a hash and a count, never content). Absent: no spans. */
  useSpans?(spans: Spans): void;
  /**
   * The one assertive region (`role="alert"`), for the hold warning only (WCAG 2.2.1, D-145c); `null` clears it.
   * It lives outside the shaped screen so a new screen does not wipe it, and it never moves focus.
   */
  alert(text: SafeText | null): void;
  /**
   * Shown while a screen is audited or laid out live (performance.md 4.2: a skeleton with the heading, `SKELETON_AFTER_MS`). The caller of `show` begins it with the
   * heading and ends it when `show` is done. `showOriginal` drops it. Absent (a test surface): no skeleton.
   */
  readonly skeleton?: Skeleton;
  /**
   * Resolves ahead of time the words of copy keys with no placeholder, for the language and plain/original choice a screen will be drawn in (T-535). The next draw
   * reads them instead of resolving again; nothing is drawn and nothing about the visitor is used. Absent (a test surface): nothing is done.
   */
  prime?(keys: readonly CopyKey[], how: { readonly locale: string; readonly plain: boolean }): void;
  /** Fail open or stop: hide the shaped screen and put the visitor back on the original page. */
  showOriginal(): void;
}

export type ScreensResult =
  | { readonly ok: true; readonly pages: readonly ScreenPlan[] }
  | { readonly ok: false; readonly errors: readonly SsError[] };

/** One step to checked plans, for the visitor's derived presentation. Never calls a model (R2). */
export interface ScreenSource {
  (
    step: FlowStep,
    derived: Derived,
    state: FlowState,
    opts?: {
      /** After a refused press: every page carries an `ss-error-summary` node and is checked with it. */
      readonly summary?: boolean;
      /** While a hold can be extended: a status line and a More time button follow the h1 of every page (D-113). */
      readonly hold?: HoldSpec;
      /** The lean room list: read each listed room's details into the data before the page is built (room-details.ts). */
      readonly details?: StayDetails;
      /** The choice's own list has no options (flow/empty-spec.ts `isEmptyChoice`): show the site's empty screen, with the nearest alternatives, if it wrote one (T-742). */
      readonly empty?: boolean;
      /** A whole layout the build searched, to use instead of the one for this niche (the elite rung, T-236): only a plain screen takes it, and `offers` checks that it did. */
      readonly layout?: readonly ScreenPlan[];
    },
  ): Promise<ScreensResult>;
  /**
   * The checked elite layouts to try after the one that was refused (T-236, T-257; audit/next-elite.ts): the same class and viewport, other motor-slope bins, nearest first.
   * `refused` holds the plan hashes of the pages that failed. Every page of every layout has been through `checkPlan` for this visitor; the I5 gate still runs when it is shown.
   * Absent or empty: the ladder goes straight to the lean list.
   */
  readonly offers?: (step: FlowStep, derived: Derived, state: FlowState, refused: readonly string[]) => Promise<readonly (readonly ScreenPlan[])[]>;
  /** The first step of the screen that shows `id` (a run of collect steps asked at once, or the lean room page, D-156). Absent: `id`. */
  readonly startOf?: (id: StepId, derived: Derived) => StepId;
  /** True for a step that has no screen of its own for this visitor: the page before it stays (the lean room page, D-156). Absent: false. */
  readonly skips?: (id: StepId, derived: Derived) => boolean;
  /** True for a write step that has a screen of its own for this visitor (one-step: "Hold this room?" is asked alone, design-doc §28). Absent: false. */
  readonly owns?: (id: StepId, derived: Derived) => boolean;
  /** True for a step that is the first (or only) step of a screen the visitor counts in "Step n of m" (A-042). Absent: every step with a form, choice, details or review. */
  readonly counted?: (id: StepId, derived: Derived) => boolean;
  /** The copy keys of the next screen after the step `id`, the words it will ask for first (T-535); nothing is built or solved. Absent: none. */
  readonly nextKeys?: (id: StepId, derived: Derived) => readonly CopyKey[];
  /** The checked teach-back screen for a round of the question (teachback-screen.ts). Absent: the site asks no question. */
  readonly teach?: (round: Round, expected: number, derived: Derived) => ScreensResult;
}
