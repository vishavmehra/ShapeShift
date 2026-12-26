// What the solver is given and what it returns. Pure types plus the catalog view.
// The solver sees a ScreenSpec (form, review or info), not a FlowStep: a FlowStep names fields but
// not their types, which live in the action schemas. The adapter (flow/step-spec) fills the spec;
// the solver only chooses chunking, components, target size and order, and writes copy keys and
// bindings from the spec.
import type {
  BindingPath,
  ComponentName,
  CopyKey,
  Derived,
  ItemTemplate,
  MoreDetail,
  PlanParams,
  PlanSource,
  ReviewGroup,
  RowTemplate,
  ScreenPlan,
  StepId,
  TextRef,
} from '../types';

export type FieldKind = 'text' | 'number' | 'date' | 'choice';

/** A choice whose options come from data (a card or row per option). */
export interface ChoiceSpec {
  readonly itemsFrom: BindingPath;
  /** Shape when shown as cards (`ss-choice-cards`). */
  readonly card: ItemTemplate;
  /** Shape when shown as a list (`ss-choice-list`): the value stored and the label shown. */
  readonly row: RowTemplate;
  /** The most options this choice can show; used only for cost and for deciding on "more". */
  readonly n: number;
  /** Copy key of the "more" control when cards hide options beyond CARDS_MAX. */
  readonly more?: CopyKey;
}

export interface FieldSpec {
  readonly name: string;
  readonly kind: FieldKind;
  /** Label for inputs, legend for a list; cards carry their own titles. */
  readonly label: CopyKey;
  readonly hint?: CopyKey;
  readonly required?: boolean;
  /**
   * A personal field (name, email): its answer lives in the vault. Data classification for the
   * flow, never a layout input: the solver and the plan cache key ignore it (R6). Absent or `true`.
   */
  readonly vault?: true;
  /** For `choice`: the flow action it drives, for example `$flow.choose` (invariant I2). */
  readonly action?: BindingPath;
  /** For `text`: HTML input type and autocomplete token (WCAG 1.3.5). */
  readonly inputType?: 'text' | 'email' | 'tel';
  readonly autocomplete?: string;
  /** For `number` (integer or binding) and `date` (binding). */
  readonly min?: number | BindingPath;
  readonly max?: number | BindingPath;
  /** Required when `kind` is `choice`. */
  readonly choice?: ChoiceSpec;
}

export interface ButtonSpec {
  readonly label: CopyKey;
  readonly action: BindingPath;
}

/** What every screen kind carries. */
interface ScreenBase {
  readonly step: StepId;
  readonly title: CopyKey;
  readonly titleParams?: PlanParams;
  /**
   * Buttons after the primary on every page, for example back and cancel. Secondary look, in this
   * order. Each label's `boundTo` must name its own action (I7). A review's per-group "Change"
   * control is not here: it is `ReviewGroup.change`.
   */
  readonly secondary?: readonly ButtonSpec[];
}

/** A form step: collected fields or a choice. The default kind (`kind` may be left out). */
export interface StepSpec extends ScreenBase {
  readonly kind?: 'form';
  /** In flow order. The solver keeps this order and shows every field (I6). */
  readonly fields: readonly FieldSpec[];
  /** The last screen's primary button. */
  readonly submit: ButtonSpec;
  /** The button on every screen before the last, when the step is split. */
  readonly advance: ButtonSpec;
}

/**
 * A review step (I8): one `ss-review` per page. Groups are never split, merged, reordered or
 * dropped; the chunk limit counts groups. The commit control is `submit`: last page only (I3).
 */
export interface ReviewSpec extends ScreenBase {
  readonly kind: 'review';
  readonly groups: readonly ReviewGroup[];
  readonly submit: ButtonSpec;
  readonly advance: ButtonSpec;
}

/** One `ss-text-block`: a copy key (with `params` for its tokens) or a data binding. */
export interface TextBlockSpec {
  readonly text: TextRef;
  readonly params?: PlanParams;
}

/** Long text kept off the screen but counted: `fields` become `plan.moreDetails` (I6). */
export interface InfoDetails {
  /** Copy key of the disclosure, with one token `⟦N1⟧` for the count. */
  readonly text: CopyKey;
  /** Data field paths, for example `get_room_details.accessibility`, each alone or with the copy key of its label (D-98). At least one. */
  readonly fields: readonly MoreDetail[];
}

/**
 * An info or result step. Always one page: it is reading, not interaction, so the chunk limit does
 * not apply; text too long for a screen goes in `details`. A result has no `submit` (terminal).
 */
export interface InfoSpec extends ScreenBase {
  readonly kind: 'info';
  /** In order, all shown. */
  readonly blocks: readonly TextBlockSpec[];
  readonly details?: InfoDetails;
  readonly submit?: ButtonSpec;
}

/** The nearest alternatives of an empty choice: a list whose every row is one tap that answers `field`. */
export interface AltSpec {
  /** The flow field a tap answers, for example `checkIn` (a question of an earlier step). */
  readonly field: string;
  /** The flow intent a tap fires: `$flow.alternative`. */
  readonly action: BindingPath;
  /** Legend of the list, a copy key. */
  readonly legend: CopyKey;
  readonly itemsFrom: BindingPath;
  /** `value` is the leaf that holds the answer; `label` is the site's words for one alternative. */
  readonly row: RowTemplate;
  /** The most alternatives; used for cost only. */
  readonly n: number;
}

/**
 * A choose step whose list has no options (design-doc §18 "Empty", T-742): the heading, the nearest alternatives as
 * one-tap choices, and Back. It has no primary button: a tap on an alternative is the action. One page, always.
 */
export interface EmptySpec extends ScreenBase {
  readonly kind: 'empty';
  readonly alt: AltSpec;
}

/** What the flow adapter gives the solver for one step. */
export type ScreenSpec = StepSpec | ReviewSpec | InfoSpec;

/** Everything the solver can lay out: a `ScreenSpec`, or the empty screen of a choice (which the flow asks for only from the data, never from a step alone). */
export type SolverSpec = ScreenSpec | EmptySpec;

/**
 * A hold is live (WCAG 2.2.1 Timing Adjustable, flow.md S-54). Every screen of every step then
 * carries a status line and a "More time" button straight after the h1. The flow decides when a
 * hold is live and never passes one where an extension is refused (a result or the booking step).
 */
export interface HoldSpec {
  /** For example "Your room is held until ⟦D1⟧", with `D1` bound to the expiry in the data. */
  readonly status: TextBlockSpec;
  /** "More time". Its label's `boundTo` must name the same action (I7); a write needs I3's allowance. */
  readonly more: ButtonSpec;
}

/** The components the loaded catalog offers; anything not listed is unavailable (I1). */
export interface CatalogView {
  /** The catalog.schema.json version, for example `0.4.0`. Pinned into every plan (D-72). */
  readonly version: string;
  readonly components: ReadonlySet<ComponentName>;
}

export interface SolveInput {
  readonly step: SolverSpec;
  readonly derived: Derived;
  /** Present exactly while a hold is live. Absent, the plans are as if holds did not exist. */
  readonly hold?: HoldSpec;
  readonly catalog: CatalogView;
  /** Window height in px: where the layout model runs out of screen. Supplied, never assumed. */
  readonly viewportHeightPx: number;
  /** Default `live`; the build tool passes `shipped`. */
  readonly source?: PlanSource;
}

export interface Solved {
  /** One plan per screen, in order. Every plan carries the same `step`. */
  readonly plans: readonly ScreenPlan[];
  /** The tap-target size the layout was costed with; the caller sets `--ss-target` from it. */
  readonly targetPx: number;
  /** Model cost in ms (technical-doc §5.3). For comparing candidates, not for display. */
  readonly cost: number;
}

export type SolveError =
  | 'bad-viewport'
  | 'bad-spec' // a choice field without a ChoiceSpec
  | 'no-component'; // the catalog lacks a heading, button or field component

export type SolveResult =
  | { readonly ok: true; readonly value: Solved }
  | { readonly ok: false; readonly reason: SolveError; readonly detail?: string };
