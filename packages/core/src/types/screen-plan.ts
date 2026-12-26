// ScreenPlan v2 (api-contracts §5; v2 = `MoreDetail` entries, D-98). Declarative and string-free: every piece of text is a copy
// key (invariant I4) or a binding path into data; there is no field that can hold a literal
// sentence. Size limit (4 KB) and `planHash` rules live in the compiler.
// Node shapes follow schemas/catalog.schema.json (0.2.0, decision D-45): `ScreenNode` is the union
// of every component's properties, all optional, because the compiler reads nodes uniformly. The
// schema (Ajv, invariant I1) is what rejects a property on the wrong component.
import type { ClassId } from './derived';
import type { CopyKey, PlaceholderId } from './copy';
import type { StepId } from './primitives';

/**
 * The only roots a binding may start from. `$vault.<field>` names a personal value the renderer
 * reads on the device at render time (D-111); the schema allows it only as a review line value.
 */
export type BindingRoot = '$data' | '$flow' | '$item' | '$hidden' | '$vault';
/** For example `$data.search_rooms.count`. */
export type BindingPath = `${BindingRoot}.${string}`;

/** Text a node shows: a copy key, or a data value bound at render time (never a literal). */
export type TextRef = CopyKey | BindingPath;

/** Catalog component name. Invariant I1 checks it against the loaded catalog allowlist. */
export type ComponentName = `ss-${string}`;

export type HeadingLevel = 1 | 2 | 3 | 4 | 5 | 6;

/**
 * Which flow action or field a control drives (checked by invariant I2). Inputs (`ss-text`,
 * `ss-stepper`, `ss-date`) bind a `field` only; buttons bind an `action` only; cards need an
 * `action`; a list needs a `field`. The schema enforces which, per component.
 */
export interface NodeBinding {
  /** For example `$flow.choose`. */
  readonly action?: BindingPath;
  readonly field?: string;
}

/** Placeholder token id to the data path that fills it, for example `{ N1: '$data.x.count' }`. */
export type PlanParams = Readonly<Record<PlaceholderId, BindingPath>>;

/** One card of `ss-choice-cards` (the `item` of that component). */
export interface ItemTemplate {
  readonly title: TextRef;
  readonly lines: readonly CopyKey[];
  /** Label key; its `boundTo` must equal the control's bound action (invariant I7). */
  readonly button: CopyKey;
}

/**
 * A disclosure under a list row (lean room list, design-doc §28): `text` is its summary, `lines` what opens. Inside it
 * `$item` is the row item's `details` record (a read the shell joined to the row, never the model's), and the tokens of a
 * copy key fill from that record by name, as on a card. A row whose item has no `details` shows no disclosure.
 */
export interface RowDetails {
  readonly text: CopyKey;
  readonly lines: readonly TextRef[];
}

/** One row of `ss-choice-list` fed from data (the `item` of that component). */
export interface RowTemplate {
  /** The value stored when the row is chosen, for example `$item.id`. */
  readonly value: BindingPath;
  readonly label: TextRef;
  readonly details?: RowDetails;
}

/** One fixed option of `ss-choice-list` (the `options` array, when not fed from data). */
export interface StaticOption {
  readonly value: string;
  readonly label: CopyKey;
}

export type ReviewLineKind = 'text' | 'price' | 'total';

/** One term/value line of `ss-review`. Never dropped (I8). */
export interface ReviewLine {
  readonly term: CopyKey;
  readonly value: CopyKey | BindingPath;
  /** Absent means `text`. */
  readonly kind?: ReviewLineKind;
}

export interface ReviewGroup {
  readonly id: string;
  /** Name of the group ("Guest details"); the change button then reads "Change Guest details" (D-84, D-95). */
  readonly label?: CopyKey;
  readonly lines: readonly ReviewLine[];
  /** Optional change control: label key and the flow action it fires. */
  readonly change?: { readonly label: CopyKey; readonly action: BindingPath };
}

export type ChoiceMode = 'radio' | 'immediate';
export type InputType = 'text' | 'email' | 'tel';
/** Absent means secondary. */
export type ButtonVariant = 'primary' | 'secondary';

export interface ScreenNode {
  readonly c: ComponentName;
  readonly level?: HeadingLevel;
  /** Heading, `ss-more-details` and `ss-review` text: a copy key. `ss-text-block` may also bind data. */
  readonly text?: TextRef;
  readonly params?: PlanParams;
  readonly bind?: NodeBinding;
  readonly items_from?: BindingPath;
  readonly limit?: number;
  /** Cards use an `ItemTemplate`, a list uses a `RowTemplate`; tell them apart with `'lines' in item`. */
  readonly item?: ItemTemplate | RowTemplate;
  readonly count?: BindingPath;
  // Added for catalog 0.2.0 (all optional, so existing readers keep working).
  /** Label of `ss-button` and of the inputs `ss-text`, `ss-stepper`, `ss-date`. */
  readonly label?: CopyKey;
  /** Legend of `ss-choice-list`. */
  readonly legend?: CopyKey;
  readonly hint?: CopyKey;
  readonly mode?: ChoiceMode;
  readonly variant?: ButtonVariant;
  readonly fullWidth?: boolean;
  readonly type?: InputType;
  /** HTML autocomplete tokens, for example `email` (WCAG 1.3.5). */
  readonly autocomplete?: string;
  readonly multiline?: boolean;
  readonly required?: boolean;
  /** `ss-stepper`: integer or binding. `ss-date`: binding. */
  readonly min?: number | BindingPath;
  readonly max?: number | BindingPath;
  readonly options?: readonly StaticOption[];
  /** Level of the card titles in `ss-choice-cards`. */
  readonly headingLevel?: 2 | 3;
  readonly groups?: readonly ReviewGroup[];
  // Added for catalog 0.4.0 (`ss-chart`, accessibility.md §5.12).
  /** `ss-chart`: the bound `{ labels, series: [{ name, values }] }` the drawing and the data table are made from. */
  readonly data?: BindingPath;
  /** `ss-chart`: names the chart and its data table. */
  readonly caption?: CopyKey;
  /** `ss-chart`: the text summary shown first; without one the element writes a sentence from the highest and lowest value. */
  readonly summary?: TextRef;
  /** `ss-chart`: heads the first column of the data table. */
  readonly category?: CopyKey;
}

/** Where a plan came from. Excluded from `planHash`. */
export const PLAN_SOURCES = ['shipped', 'cache', 'live'] as const;
export type PlanSource = (typeof PLAN_SOURCES)[number];

/**
 * Where one screen sits in a step the solver split (D-64). Present only when the step splits;
 * a plan of an unsplit step omits it. The h1 copy key is the same on every page; the render
 * shell adds "Part n of m" from a copy key. The flow sequences pages inside a step.
 */
export interface PlanPage {
  /** 0-based. */
  readonly index: number;
  /** Number of pages in the step; at least 2. */
  readonly count: number;
}

/**
 * One entry of `plan.moreDetails` (D-98, B-067): a data path alone (v1: the value shows with no name),
 * or a path with the copy key that names it, drawn as a term/value line under "More details".
 */
export type MoreDetail = string | { readonly path: string; readonly term: CopyKey };

/** The data path of an entry, whichever form it has. */
export const pathOf = (d: MoreDetail): string => (typeof d === 'string' ? d : d.path);

/** The ScreenPlan version written today. v1 held string entries only; `migrate/plan.ts` lifts it. */
export const PLAN_VERSION = 2 as const;

export interface ScreenPlan {
  readonly v: typeof PLAN_VERSION;
  /** Catalog major version the plan is pinned to; a mismatch forces a re-solve. */
  readonly catalog: string;
  readonly step: StepId;
  readonly class: ClassId;
  readonly nodes: readonly ScreenNode[];
  /** Data fields shown under "More details" (invariant I6): a path, or a path with its term key (D-98). */
  readonly moreDetails: readonly MoreDetail[];
  readonly page?: PlanPage;
  readonly source: PlanSource;
}
