// FlowGraph v1 (api-contracts §3). Authored by the owner or drafted by `shapeshift infer`.
// Field names are snake_case exactly as in the JSON file.
import type { CopyKey } from './copy';
import type { ActionName, StepId } from './primitives';

export const FLOW_STEP_KINDS = [
  'collect',
  'read',
  'choose',
  'info',
  'write',
  'review',
  'irreversible',
  'result',
] as const;
export type FlowStepKind = (typeof FLOW_STEP_KINDS)[number];

/** A collected field that fills one input argument of an action. */
export interface ActionArgField {
  readonly name: string;
  readonly action: ActionName;
  readonly arg: string;
}

/** A collected personal field. Its value goes to the vault and only reaches actions as sly_data. */
export interface VaultField {
  /** Also the vault key. */
  readonly name: string;
  readonly vault: true;
  /** HTML autocomplete token, for example `name` or `email`. */
  readonly autocomplete?: string;
}

export type CollectField = ActionArgField | VaultField;

interface StepBase {
  readonly id: StepId;
  readonly title_key?: CopyKey;
}

/** Steps that continue to another step. */
interface StepWithNext extends StepBase {
  readonly next: StepId;
}

export interface CollectStep extends StepWithNext {
  readonly kind: 'collect';
  readonly fields: readonly CollectField[];
}

export interface ReadStep extends StepWithNext {
  readonly kind: 'read';
  readonly action: ActionName;
}

export interface ChooseStep extends StepWithNext {
  readonly kind: 'choose';
  /** Path into a read action's output, for example `search_rooms.rooms`. */
  readonly options_from: string;
  readonly field: string;
}

export interface InfoStep extends StepWithNext {
  readonly kind: 'info';
  /** A read action whose output is shown. */
  readonly data_from: ActionName;
}

export interface WriteStep extends StepWithNext {
  readonly kind: 'write';
  readonly action: ActionName;
  /** Action that reverses this write; must exist. */
  readonly undo?: ActionName;
  /** Write that gives more time on this write (D-57), for example `extend_hold`; must exist. */
  readonly extend?: ActionName;
}

export interface ReviewStep extends StepWithNext {
  readonly kind: 'review';
  /** The irreversible action this review is for. */
  readonly for: ActionName;
}

export interface IrreversibleStep extends StepWithNext {
  readonly kind: 'irreversible';
  readonly action: ActionName;
  /** Read action used to find out what happened after an unknown outcome (R3). */
  readonly reconcile_with: ActionName;
}

/** Terminal step: no `next`. */
export interface ResultStep extends StepBase {
  readonly kind: 'result';
}

export type FlowStep =
  | CollectStep
  | ReadStep
  | ChooseStep
  | InfoStep
  | WriteStep
  | ReviewStep
  | IrreversibleStep
  | ResultStep;

export interface FlowGraph {
  readonly version: 1;
  readonly flow: string;
  readonly title_key: CopyKey;
  readonly steps: readonly FlowStep[];
  /** Step ids a Concierge agent may suggest (the visitor still has to tap). */
  readonly suggestable?: readonly StepId[];
}
