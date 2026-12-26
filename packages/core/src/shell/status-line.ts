// Which status line the flow's state calls for (copy keys only, R4). PURE. The shell turns the key into words
// and hands them to the surface's one polite region.
import type { FlowState, GraphIndex as Indexed } from '../flow/state';

/** Generic status lines (core copy). A site may add `status.reason.<CODE>` keys for its own refusals; its `reason.<CODE>` keys are written for the assistant and are never shown here. */
export const STATUS = {
  running: 'status.working',
  reconciling: 'status.checking',
  still_unknown: 'status.unknown',
  failed: 'status.failed',
  declined: 'status.declined',
  not_found: 'status.not_found',
} as const;

/** A refused or failed undo or extend leaves the flow where it was (flow/reducer), so the receipt is what says it failed. */
function sideFailed(s: FlowState, ix: Indexed): boolean {
  const at = ix.byId.get(s.step);
  return at?.kind === 'write' && [at.undo, at.extend].some((a) => a !== undefined && s.receipts[a]?.status === 'error');
}

/** The key to say now, or null for nothing. `failed` gives the failure line (the site's own for the last refusal, else the generic one). */
export function statusKey(s: FlowState, ix: Indexed, failed: () => string): string | null {
  if (s.phase === 'failed') return failed();
  if (s.phase === 'running') return STATUS.running;
  if (s.phase === 'reconciling') return STATUS.reconciling;
  if (s.phase === 'still_unknown') return STATUS.still_unknown;
  if (s.phase === 'collecting' && sideFailed(s, ix)) return failed();
  return s.notice === null ? null : STATUS[s.notice];
}

/** The failure line: the site's own `status.reason.<CODE>` for the last refusal if it has one, else the generic one. */
export const failedKeyOf = (code: string | undefined, has: (key: string) => boolean): string =>
  code !== undefined && has(`status.reason.${code}`) ? `status.reason.${code}` : STATUS.failed;

/** Said once, assertively, when the shaped screens give way to the original page (flow.md F-01, B-072). Core copy, so every site has it. */
export const FAIL_OPEN_KEY = 'status.fail_open';
