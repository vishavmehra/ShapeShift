// RuntimeReceipt -> Receipt (+ the PII-free ReceiptSummary events may carry). Pure.
import type { Effect } from '../types/effects';
import type { ActionName, JsonPrimitive, JsonValue } from '../types/primitives';
import type { Receipt, ReceiptId, ReceiptStatus, ReceiptSummary, RuntimeReceipt } from '../types/receipt';

export interface Mapped {
  readonly receipt: Receipt;
  readonly summary: ReceiptSummary;
}

export function isJsonValue(v: unknown): v is JsonValue {
  if (v === null || ['string', 'number', 'boolean'].includes(typeof v)) return true;
  if (Array.isArray(v)) return v.every(isJsonValue);
  if (typeof v !== 'object') return false;
  return Object.values(v as Record<string, unknown>).every(isJsonValue);
}

/**
 * Flat highlights for FlowEvents: numbers and booleans at the top level, and a `<key>Count` for
 * each array. Strings are never included, because a string is where a personal value would be.
 */
function highlights(output: JsonValue | undefined): Record<string, JsonPrimitive> | undefined {
  if (output === undefined || output === null || typeof output !== 'object') return undefined;
  if (Array.isArray(output)) return { count: output.length };
  const out: Record<string, JsonPrimitive> = {};
  for (const [key, v] of Object.entries(output)) {
    if (typeof v === 'number' || typeof v === 'boolean') out[key] = v;
    else if (Array.isArray(v)) out[`${key}Count`] = v.length;
  }
  return Object.keys(out).length ? out : undefined;
}

/**
 * A site refusal: the action ran and said no, as `{ ok: false, code, reason }` (api-contracts §10D).
 * The runtime still calls it `succeeded`. Returns the machine code, never the reason text.
 */
export function refusalCode(output: unknown): string | undefined {
  if (typeof output !== 'object' || output === null || Array.isArray(output)) return undefined;
  const o = output as Record<string, unknown>;
  return o['ok'] === false ? String(o['code'] ?? 'refused') : undefined;
}

/** A receipt the port makes itself: the call never reached the runtime, or the visitor declined. */
export function synthesize(
  action: ActionName,
  status: ReceiptStatus,
  receiptId: string,
  effect?: Effect,
  code?: string,
): Mapped {
  const id = receiptId as ReceiptId;
  const receipt: Receipt = {
    action,
    status,
    receiptId: id,
    ...(effect ? { effect } : {}),
    ...(code ? { code } : {}),
  };
  return { receipt, summary: { action, status, receiptId: id } };
}

/** `r.slyData` must already be consumed and dropped by the caller. */
export function mapReceipt(
  r: RuntimeReceipt,
  action: ActionName,
  effect: Effect,
  fallbackId: string,
): Mapped {
  const receiptId = (r.requestId ?? fallbackId) as ReceiptId;
  const output = r.status === 'succeeded' && isJsonValue(r.result) ? r.result : undefined;
  // `r.error` is deliberately not mapped: it is server text and may echo visitor input.
  const receipt: Receipt = {
    action,
    status: r.status,
    receiptId,
    effect,
    ...(output !== undefined ? { output } : {}),
  };
  const summary = highlights(output);
  return {
    receipt,
    summary: { action, status: r.status, receiptId, ...(summary ? { summary } : {}) },
  };
}
