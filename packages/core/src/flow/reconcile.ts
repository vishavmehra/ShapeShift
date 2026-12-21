// Reconcile schedule (flow.md S-13, technical-doc §7.4, R3). Pure: the port owns the timers and
// the reads. After an unknown outcome the irreversible action is NEVER run again; the flow reads
// `reconcile_with` at RECONCILE_FIRST_MS and RECONCILE_SECOND_MS after the unknown receipt.
import { RECONCILE_FIRST_MS, RECONCILE_SECOND_MS } from '../config/thresholds';
import type { ReconcileOutcome } from '../types';

/** What one reconcile read said: the booking was found, was not there, or the read itself failed. */
export type ReconcileRead = 'found' | 'none' | 'error';

export type ReconcileNext =
  | { readonly read: true; /** Milliseconds after the unknown receipt. */ readonly atMs: number }
  | { readonly read: false; readonly outcome: ReconcileOutcome };

export function nextReconcile(reads: readonly ReconcileRead[]): ReconcileNext {
  if (reads.includes('found')) return { read: false, outcome: 'succeeded' };
  if (reads.includes('error')) return { read: false, outcome: 'unknown' }; // "We couldn't check"
  if (reads.length === 0) return { read: true, atMs: RECONCILE_FIRST_MS };
  if (reads.length === 1) return { read: true, atMs: RECONCILE_SECOND_MS };
  return { read: false, outcome: 'not_found' }; // two empty reads
}
