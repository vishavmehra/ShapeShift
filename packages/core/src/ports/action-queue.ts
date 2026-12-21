// FIFO action queue, one action in flight (technical-doc §7.3, architecture §12).
//  - Idempotency key = SHA-256(JCS({flow, step, action, args})) (decisions D-47 batch 2: the action
//    name is part of the key). A second activation with the same key
//    while the first is queued or running joins it and runs nothing (S-12d).
//  - After an irreversible action succeeds, or any non-read action ends `unknown`, the key stays:
//    that action is never run again (R3). Other outcomes release the key, so "No" then "Yes"
//    works.
//  - `reconcile` answers an unknown outcome with reads only, at 3 s and 15 s (S-13).
import canonicalize from 'canonicalize';
import { RECONCILE_FIRST_MS, RECONCILE_SECOND_MS } from '../config/thresholds';
import type { ReconcileOutcome } from '../types/flow-event';
import type { ActionName, JsonValue, StepId } from '../types/primitives';
import type { Receipt } from '../types/receipt';
import type { DirectOutcome, FirstCall, RunDirect } from './direct-action-port';
import type { Bag, JsonArgs } from './runtime-engine';

export interface ActionJob {
  readonly flow: string;
  readonly step: StepId;
  readonly action: ActionName;
  readonly args: JsonArgs;
  /** Personal values for the action. Never part of the key, never stored here. */
  readonly slyData?: Bag;
  /** An undo that runs first, inside this action's one dialog (D-67, D-91). Not part of the key. */
  readonly first?: FirstCall;
}

export interface QueueOutcome extends DirectOutcome {
  readonly idemKey: string;
  /** True when this call joined, or repeated, an earlier one and ran nothing. */
  readonly duplicate: boolean;
  /** The outcome is unknown for a non-read action: the flow must enter `reconcile`. */
  readonly needsReconcile: boolean;
}

export interface ReconcileRead {
  /** The FlowGraph's `reconcile_with` read. */
  readonly action: ActionName;
  readonly args: JsonArgs;
  /** True when the read's output shows the original action took effect. */
  readonly found: (output: JsonValue | undefined) => boolean;
}

export interface ActionQueue {
  enqueue(job: ActionJob): Promise<QueueOutcome>;
  reconcile(read: ReconcileRead): Promise<ReconcileOutcome>;
}

// VERIFY IN BROWSER: crypto.subtle needs a secure context (https or localhost).
export async function idemKey(
  job: Pick<ActionJob, 'flow' | 'step' | 'action' | 'args'>,
): Promise<string> {
  const jcs = canonicalize({ flow: job.flow, step: job.step, action: job.action, args: job.args });
  if (jcs === undefined) throw new Error('idempotency key: not canonicalizable');
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(jcs));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

const stays = (r: Receipt): boolean =>
  (r.status === 'unknown' && r.effect !== 'read') ||
  (r.status === 'succeeded' && r.effect === 'irreversible');

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export function createActionQueue(deps: { readonly run: RunDirect }): ActionQueue {
  const { run } = deps;
  const keys = new Map<string, Promise<QueueOutcome>>();
  let tail: Promise<unknown> = Promise.resolve();
  // ponytail: one global lane. Per-flow lanes only if two sites ever share a page.
  const exclusive = <T>(fn: () => Promise<T>): Promise<T> => {
    const p = tail.then(fn, fn);
    tail = p.catch(() => undefined);
    return p;
  };

  // Keys are worked out one after another. `crypto.subtle.digest` may finish in any order, and a job that
  // finished first would claim its key and its place in the lane ahead of an earlier one: the second
  // press would become the original and two writes could swap places. Calls now claim in call order.
  let keyTail: Promise<unknown> = Promise.resolve();
  const keyInOrder = (job: ActionJob): Promise<string> => {
    const p = keyTail.then(() => idemKey(job));
    keyTail = p.catch(() => undefined);
    return p;
  };

  async function enqueue(job: ActionJob): Promise<QueueOutcome> {
    const key = await keyInOrder(job);
    const earlier = keys.get(key);
    if (earlier) return { ...(await earlier), duplicate: true };
    const p = exclusive(() => run(job.action, job.args, job.slyData, job.first)).then(
      (o): QueueOutcome => ({
        ...o,
        idemKey: key,
        duplicate: false,
        needsReconcile: o.receipt.status === 'unknown' && o.receipt.effect !== 'read',
      }),
    );
    keys.set(key, p);
    p.then(
      (o) => {
        if (!stays(o.receipt)) keys.delete(key);
      },
      () => keys.delete(key),
    );
    return p;
  }

  async function reconcile(read: ReconcileRead): Promise<ReconcileOutcome> {
    const start = Date.now();
    for (const at of [RECONCILE_FIRST_MS, RECONCILE_SECOND_MS]) {
      await sleep(Math.max(0, at - (Date.now() - start)));
      const { receipt } = await exclusive(() => run(read.action, read.args));
      if (receipt.status !== 'succeeded') return 'unknown'; // StillUnknown: the read itself failed
      if (read.found(receipt.output)) return 'succeeded';
    }
    return 'not_found';
  }

  return { enqueue, reconcile };
}
