// Internal error format (api-contracts §10G).

export const SS_ERROR_CODES = [
  'VALIDATION',
  'INVARIANT',
  'AUDIT',
  'ACTION',
  'TURN',
  'CONFIG',
] as const;
export type SsErrorCode = (typeof SS_ERROR_CODES)[number];

/**
 * `detail` names fields and rules (for example `"I8: missing cleaningFee"`). It never contains
 * visitor values, model text or profile values.
 */
export interface SsError {
  readonly code: SsErrorCode;
  readonly detail: string;
  /** Where it happened, for example `compile.invariants.I8`. */
  readonly at: string;
}
