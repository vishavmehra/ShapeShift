// ScreenPlan v1 (api-contracts §5). Declarative and string-free: every piece of text is a copy
// key (invariant I4) or a binding path into data; there is no field that can hold a literal
// sentence. Size limit (4 KB) and `planHash` rules live in the compiler.
import type { ClassId } from './derived';
import type { CopyKey, PlaceholderId } from './copy';
import type { StepId } from './primitives';

/** The only roots a binding may start from. */
export type BindingRoot = '$data' | '$flow' | '$item' | '$hidden';
/** For example `$data.search_rooms.count`. */
export type BindingPath = `${BindingRoot}.${string}`;

/** Text a node shows: a copy key, or a data value bound at render time (never a literal). */
export type TextRef = CopyKey | BindingPath;

/** Catalog component name. Invariant I1 checks it against the loaded catalog allowlist. */
export type ComponentName = `ss-${string}`;

export type HeadingLevel = 1 | 2 | 3 | 4 | 5 | 6;

/** Which flow action or field a control drives (checked by invariant I2). */
export interface NodeBinding {
  /** For example `$flow.choose`. */
  readonly action: BindingPath;
  readonly field?: string;
}

/** Placeholder token id to the data path that fills it, for example `{ N1: '$data.x.count' }`. */
export type PlanParams = Readonly<Record<PlaceholderId, BindingPath>>;

/** One card or row of a repeated list. */
export interface ItemTemplate {
  readonly title: TextRef;
  readonly lines: readonly CopyKey[];
  /** Label key; its `boundTo` must equal the control's bound action (invariant I7). */
  readonly button: CopyKey;
}

export interface ScreenNode {
  readonly c: ComponentName;
  readonly level?: HeadingLevel;
  readonly text?: CopyKey;
  readonly params?: PlanParams;
  readonly bind?: NodeBinding;
  readonly items_from?: BindingPath;
  readonly limit?: number;
  readonly item?: ItemTemplate;
  readonly count?: BindingPath;
}

/** Where a plan came from. Excluded from `planHash`. */
export const PLAN_SOURCES = ['shipped', 'cache', 'live'] as const;
export type PlanSource = (typeof PLAN_SOURCES)[number];

export interface ScreenPlan {
  readonly v: 1;
  /** Catalog major version the plan is pinned to; a mismatch forces a re-solve. */
  readonly catalog: string;
  readonly step: StepId;
  readonly class: ClassId;
  readonly nodes: readonly ScreenNode[];
  /** Data field paths shown under "More details" (invariant I6). */
  readonly moreDetails: readonly string[];
  readonly source: PlanSource;
}
