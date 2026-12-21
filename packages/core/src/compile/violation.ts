// Shared result shape for the invariant checks (api-contracts §10G). `detail` names fields and
// rules only: never visitor values, model text or profile values.
import type { SsError } from '../types';

export const INVARIANT_IDS = ['I1', 'I2', 'I3', 'I4', 'I5', 'I6', 'I7', 'I8'] as const;
export type InvariantId = (typeof INVARIANT_IDS)[number];

export interface InvariantResult {
  readonly ok: boolean;
  readonly errors: readonly SsError[];
}

export function violation(id: InvariantId, detail: string): SsError {
  return { code: 'INVARIANT', detail: `${id}: ${detail}`, at: `compile.invariants.${id}` };
}

export function resultOf(errors: readonly SsError[]): InvariantResult {
  return { ok: errors.length === 0, errors };
}
