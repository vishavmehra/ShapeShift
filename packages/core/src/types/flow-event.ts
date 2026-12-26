// FlowEvent v1 (api-contracts §4; technical-doc §4.1). Appended only by the FlowStore.
// Events never contain PII: a personal value appears only as a `VaultRef` pointer, and no
// `PiiValue` is assignable to any field here (vault.ts).
import type { PresetId, InputModality } from './profile';
import type { ActionName, JsonValue, StepId, Uuid } from './primitives';
import type { ReceiptSummary } from './receipt';
import type { VaultRef } from './vault';

/** Fields every event carries. Max events per session lives in thresholds.ts. */
export interface FlowEventBase {
  readonly id: Uuid;
  /** Milliseconds since session start. */
  readonly t: number;
}

export interface StepEntered extends FlowEventBase {
  readonly type: 'StepEntered';
  /** The synthetic step id `reconcile` is used after an unknown outcome. */
  readonly stepId: StepId;
  readonly at: number;
}

export interface FieldAnswered extends FlowEventBase {
  readonly type: 'FieldAnswered';
  readonly field: string;
  /** Plain JSON, or a pointer into the vault for personal fields. */
  readonly value: JsonValue | VaultRef;
  readonly via: InputModality;
}

export interface ActionRequested extends FlowEventBase {
  readonly type: 'ActionRequested';
  readonly action: ActionName;
  /** SHA-256(JCS({flow, step, args})); drops double activations. */
  readonly idemKey: string;
}

export interface ReceiptReceived extends FlowEventBase {
  readonly type: 'ReceiptReceived';
  readonly receipts: readonly ReceiptSummary[];
  /** Id of the `ActionRequested` event this answers. */
  readonly flowEventId: Uuid;
}

/**
 * The visitor took one of the nearest alternatives an empty choice offered (design-doc §18, T-742): the answer of one
 * earlier field is replaced and the flow goes back to the step that asks it, with the other answers kept. A plain
 * value only (a date, a count): a personal field is never answered this way.
 */
export interface AlternativeChosen extends FlowEventBase {
  readonly type: 'AlternativeChosen';
  readonly field: string;
  readonly value: string | number | boolean;
  readonly via: InputModality;
}

export interface ConciergeProposed extends FlowEventBase {
  readonly type: 'ConciergeProposed';
  readonly stepId: StepId;
  /** Turn generation counter. */
  readonly gen: number;
}

export interface ModeChanged extends FlowEventBase {
  readonly type: 'ModeChanged';
  readonly preset: PresetId;
}

export type TurnAbandonReason = 'timeout' | 'user';

export interface TurnAbandoned extends FlowEventBase {
  readonly type: 'TurnAbandoned';
  readonly gen: number;
  readonly reason: TurnAbandonReason;
}

export type ReconcileOutcome = 'succeeded' | 'not_found' | 'unknown';

export interface ReconcileResult extends FlowEventBase {
  readonly type: 'ReconcileResult';
  readonly action: ActionName;
  readonly outcome: ReconcileOutcome;
}

export type FlowEvent =
  | StepEntered
  | FieldAnswered
  | ActionRequested
  | ReceiptReceived
  | AlternativeChosen
  | ConciergeProposed
  | ModeChanged
  | TurnAbandoned
  | ReconcileResult;

export type FlowEventType = FlowEvent['type'];
