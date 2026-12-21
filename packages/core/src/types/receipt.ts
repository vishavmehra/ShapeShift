// Receipts. Two layers: what the reference runtime returns (RuntimeReceipt, shape verified at
// pinned commit 59efd72, seams.txt §3.5) and what SHAPESHIFT consumes after the port maps it
// (Receipt, api-contracts §10D). Only `ports/direct-action-port.ts` converts between them.
import type { Effect } from './effects';
import type { ActionName, Brand, JsonPrimitive, JsonValue } from './primitives';

// Proven by tests/e2e/seams.spec.ts (a) and seams-confirm.spec.ts: succeeded, unknown, not_started, and a
// null result for a declined confirm. VERIFY IN RUNTIME: the runner's 'cancelled' (runner.js) is read, not run.
export const RUNTIME_RECEIPT_STATUSES = [
  'succeeded',
  'unknown',
  'not_started',
  'cancelled',
] as const;
export type RuntimeReceiptStatus = (typeof RUNTIME_RECEIPT_STATUSES)[number];

/**
 * One element of the array `engine.actions.execute()` resolves with (or `null` when the visitor
 * declined). `slyData` may be present on `succeeded`; the port must forward it to the runtime
 * and then `delete` it before anything is stored (engine.js:547).
 */
export interface RuntimeReceipt {
  /** Action ref `${base}/${network}#${name}`, not the bare name. */
  readonly action: string;
  /** `<invocationId>:<index>`. Absent on `not_started` and `cancelled`. */
  readonly requestId?: string;
  readonly status: RuntimeReceiptStatus;
  /** Present on `succeeded`. */
  readonly result?: unknown;
  /** Present on `unknown` (the action threw or timed out). */
  readonly error?: unknown;
  readonly slyData?: Readonly<Record<string, unknown>>;
}

/** Receipt id; the runtime `requestId` after mapping. */
export type ReceiptId = Brand<string, 'ReceiptId'>;

/**
 * `succeeded`, `unknown`, `not_started`, `cancelled` come straight from the runtime.
 * `error` is synthesised by the port when a call never reached the runtime (argument validation,
 * unknown action) and carries a `code`.
 */
export type ReceiptStatus = RuntimeReceiptStatus | 'error';

/** What flows consume. `output` lives in the DataStore only; it never goes into a FlowEvent. */
export interface Receipt {
  /** Bare action name. */
  readonly action: ActionName;
  readonly status: ReceiptStatus;
  readonly receiptId: ReceiptId;
  readonly output?: JsonValue;
  /** Stable machine code for `status: 'error'`. Never contains visitor values. */
  readonly code?: string;
  /** Effect level of the action this receipt is for. */
  readonly effect?: Effect;
}

/** The PII-free form of a receipt that FlowEvents may carry (api-contracts §4). */
export interface ReceiptSummary {
  readonly action: ActionName;
  readonly status: ReceiptStatus;
  readonly receiptId: ReceiptId;
  /** Flat, non-personal highlights only (for example `{ count: 3 }`). */
  readonly summary?: Readonly<Record<string, JsonPrimitive>>;
}
