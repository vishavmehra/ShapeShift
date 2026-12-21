// The seam between Site mode's shell and the screen side. Types only.
//   - `Surface` draws one checked plan into the render root (`shell/dom-surface.ts`: compile/render,
//     the sandbox audit, compile/commit), moves focus to its h1 (flow.md §14) and keeps one polite
//     status region. The shell tests use a fake.
//   - `ScreenSource` turns one flow step into checked plans (`shell/screens.ts`, every kind).
import type { CopyText } from '../ports/dialog-presenters';
import type { DataStore } from '../data/store';
import type { Derived, FlowStep, InputModality, JsonValue, SafeText, ScreenPlan, SsError, VaultRef } from '../types';
import type { FlowState } from '../flow/state';
import type { FieldError } from './errors';

/** What a tap carries: the binding of the control and the values of the fields on the page. */
export interface Tap {
  /** For example `$flow.continue`, `$flow.choose` or `$flow.hold_room`. */
  readonly action: string;
  /** Field name to value: typed text, a chosen option id, a stepper number. */
  readonly values?: Readonly<Record<string, string | number>>;
  /** For `$flow.change`: the id of the review group, which is the id of the step that owns it (D-75). */
  readonly arg?: string;
  /** How the visitor tapped; default `touch`. */
  readonly via?: InputModality;
}

export interface ScreenIO {
  /** Copy key (and values for its placeholders) to SafeText: the only text a screen may show (I4). */
  readonly text: CopyText;
  /** For `$data.*` bindings. */
  readonly data: DataStore;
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
  /** Resolves true when the tap changed something. A page `Next` is handled by the shell too. */
  onTap(tap: Tap): Promise<boolean>;
}

/** The part of the render root the shell touches: tokens and the mode attribute. */
export interface RenderRoot {
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  readonly style: { setProperty(name: string, value: string): void };
}

export interface Surface {
  readonly root: RenderRoot;
  /** Render, audit and commit one plan; focus moves to its h1. Rejects: the shell fails open. */
  show(plan: ScreenPlan, io: ScreenIO): Promise<void>;
  /** The single polite status line; `null` clears it. */
  status(text: SafeText | null): void;
  /** Fail open or stop: hide the shaped screen and put the visitor back on the original page. */
  showOriginal(): void;
}

export type ScreensResult =
  | { readonly ok: true; readonly pages: readonly ScreenPlan[] }
  | { readonly ok: false; readonly errors: readonly SsError[] };

/** One step to checked plans, for the visitor's derived presentation. Never calls a model (R2). */
export type ScreenSource = (
  step: FlowStep,
  derived: Derived,
  state: FlowState,
  /** True after a refused press: every page carries an `ss-error-summary` node and is checked with it. */
  withSummary?: boolean,
) => Promise<ScreensResult>;
