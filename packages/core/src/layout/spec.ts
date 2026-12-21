// What the solver is given and what it returns. Pure types plus the catalog view.
// The solver sees a StepSpec, not a FlowStep: a FlowStep names fields but not their types, which
// live in the action schemas. The adapter (flow/compile) fills the spec; the solver only chooses
// chunking, components, target size and order, and writes copy keys and bindings from the spec.
import type {
  BindingPath,
  ComponentName,
  CopyKey,
  Derived,
  ItemTemplate,
  PlanParams,
  PlanSource,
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
  readonly row: { readonly value: BindingPath; readonly label: TextRef };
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

export interface StepSpec {
  readonly step: StepId;
  readonly title: CopyKey;
  readonly titleParams?: PlanParams;
  /** In flow order. The solver keeps this order and shows every field (I6). */
  readonly fields: readonly FieldSpec[];
  /** The last screen's primary button. */
  readonly submit: ButtonSpec;
  /** The button on every screen before the last, when the step is split. */
  readonly advance: ButtonSpec;
}

/** The components the loaded catalog offers; anything not listed is unavailable (I1). */
export interface CatalogView {
  /** For example `0.1.0`. */
  readonly version: string;
  /** Major part, pinned into every plan. */
  readonly major: string;
  readonly components: ReadonlySet<ComponentName>;
}

export interface SolveInput {
  readonly step: StepSpec;
  readonly derived: Derived;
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
