// Runs the actions the FlowStore asks for, through the ports and nothing else: no model on any
// tap path (R2). One request at a time (the reducer refuses a second); a write or irreversible
// action is confirmed once, inside the port (D-34, D-47); an unknown outcome is reconciled with
// reads at 3 s and 15 s and never run again (R3, flow.md S-13).
import type { DataStore } from '../data/store';
import { autoRun, buildArgs, reconcileAction, undoFirst } from '../flow/guards';
import { RECONCILE, indexGraph } from '../flow/state';
import type { FlowStore } from '../flow/store';
import { watchWait, type WaitKey, type WaitTimers } from '../flow/wait-watch';
import { idemKey, type ActionQueue } from '../ports/action-queue';
import type { Mapped } from '../ports/receipt-map';
import { refusalCode } from '../ports/receipt-map';
import type { ActionContract, ActionName, JsonValue, ReceiptId, Uuid } from '../types';

const isRecord = (v: unknown): v is Readonly<Record<string, JsonValue>> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** A site refusal: the action ran and said no, as `{ok: false, code, reason}` (api-contracts §10D). */
const refusal = refusalCode;

/** The reconcile read found the booking: `{found: true}` (api-contracts §10D, find_booking). */
const found = (output: unknown): boolean => isRecord(output) && output['found'] === true;

const TIMERS: WaitTimers = { set: (run, ms) => setTimeout(run, ms), clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>) };

export interface Runner {
  /** Request `action` for the current step. False when the store, a missing value or the queue said no. */
  run(action: ActionName): Promise<boolean>;
  /** After a step is entered: run its read, fetch its info data, or start reconciling. */
  onEntry(): Promise<void>;
  /** Tab restore (F-08): run again the reads the restored flow had run, in order, to fill the DataStore. No event: the flow already holds their receipts. */
  refill(): Promise<void>;
  /** Machine code of the last refusal or failure (never text), for the status line. */
  failure(): string | undefined;
}

export function createRunner(d: {
  readonly store: FlowStore;
  readonly contracts: readonly ActionContract[];
  readonly queue: ActionQueue;
  readonly data: DataStore;
  /** An action has had no answer for a while: say so (`status.slow`, `status.still`). Never tells the visitor to press again (R3). */
  readonly onWait?: (key: WaitKey) => void;
}): Runner {
  const { store, data } = d;
  /** The queue, with the two waiting notices while a call has no answer (S-11). */
  const queue: ActionQueue = {
    reconcile: (read) => d.queue.reconcile(read),
    enqueue: (job) => {
      const waiting = d.onWait === undefined ? undefined : watchWait(d.onWait, TIMERS);
      return d.queue.enqueue(job).finally(() => waiting?.stop());
    },
  };
  const byName = new Map(d.contracts.map((c) => [c.name, c]));
  let lastFailure: string | undefined;

  /** Required inputs; all declared ones when the schema lists none. */
  const inputsOf = (c: ActionContract): string[] => {
    const required = c.inputSchema['required'];
    if (Array.isArray(required)) return required.filter((x): x is string => typeof x === 'string');
    const props = c.inputSchema['properties'];
    return isRecord(props) ? Object.keys(props) : [];
  };
  const argsFor = (action: ActionName) => {
    const contract = byName.get(action);
    return contract ? buildArgs(store.graph, store.state(), action, inputsOf(contract), (n) => data.find(n)) : undefined;
  };

  function settle(action: ActionName, eventId: string, out: Mapped): void {
    const code = refusal(out.receipt.output);
    lastFailure = code ?? (out.receipt.status === 'error' ? out.receipt.code : undefined);
    // A refusal arrives as a `succeeded` receipt; the flow must not move on as if it had worked.
    const summary = code === undefined ? out.summary : { ...out.summary, status: 'error' as const };
    if (code === undefined && out.receipt.status === 'succeeded' && out.receipt.output !== undefined) {
      data.put(action, out.receipt.output);
    }
    store.dispatch({ type: 'ReceiptReceived', flowEventId: eventId as Uuid, receipts: [summary] });
  }

  /**
   * D-91: a hold that still stands is released first, inside the new hold's one dialog (D-67), and
   * only if that went through is the new one made. A refused, declined or unknown release stops
   * here: the flow shows why, and the new hold is never asked for.
   */
  async function runAfterUndo(action: ActionName, undo: ActionName, step: string): Promise<boolean> {
    const args = argsFor(action);
    const undoArgs = argsFor(undo);
    if (!args?.ok || !undoArgs?.ok) return false;
    const firstJob = { flow: store.graph.flow, step, action: undo, args: undoArgs.args };
    const job = { flow: store.graph.flow, step, action, args: args.args, first: { action: undo, args: undoArgs.args } };
    const asked = store.dispatch({ type: 'ActionRequested', action: undo, idemKey: await idemKey(firstJob) });
    if (!asked.ok) return false;
    const out = await queue.enqueue(job);
    if (out.first === undefined) {
      // The whole call failed before the release ran (not ready, not confirmed): settle it as the release.
      settle(undo, asked.event.id, { receipt: { ...out.receipt, action: undo }, summary: { ...out.summary, action: undo } });
      return true;
    }
    settle(undo, asked.event.id, out.first);
    // Released. On the write step itself the flow stays put (flow/reducer unwind); if it stepped back, go forward again.
    if (out.first.receipt.status !== 'succeeded' || refusal(out.first.receipt.output) !== undefined) return true;
    if (store.state().step !== step && !store.dispatch({ type: 'StepEntered', stepId: step }).ok) return true;
    const again = store.dispatch({ type: 'ActionRequested', action, idemKey: await idemKey(job) });
    if (!again.ok) return true;
    settle(action, again.event.id, out);
    return true;
  }

  async function run(action: ActionName): Promise<boolean> {
    const state = store.state();
    const undo = undoFirst(store.graph, state, action);
    if (undo !== null) return runAfterUndo(action, undo, state.step);
    const args = argsFor(action);
    if (!args?.ok) return false;
    const job = { flow: store.graph.flow, step: state.step, action, args: args.args };
    const req = store.dispatch({ type: 'ActionRequested', action, idemKey: await idemKey(job) });
    if (!req.ok) return false; // double activation, busy, or not allowed now
    const out = await queue.enqueue(job);
    if (out.duplicate) return true; // joined an earlier call, which settles the flow
    settle(action, req.event.id, out);
    if (out.needsReconcile) await reconcile();
    return true;
  }

  async function reconcile(): Promise<void> {
    const state = store.state();
    const read = reconcileAction(store.graph, state);
    const unresolved = state.unresolved;
    if (!read || unresolved === null) return;
    const args = argsFor(read);
    if (!args?.ok) {
      store.dispatch({ type: 'ReconcileResult', action: unresolved, outcome: 'unknown' });
      return;
    }
    const job = { flow: store.graph.flow, step: RECONCILE, action: read, args: args.args };
    const req = store.dispatch({ type: 'ActionRequested', action: read, idemKey: await idemKey(job) });
    if (!req.ok) return;
    const outcome = await queue.reconcile({
      action: read,
      args: args.args,
      found: (output) => {
        const yes = found(output);
        // The result screen shows the booking as the action's own output (`$data.<irreversible action>.…`), the way a direct success is.
        if (yes && output !== undefined) data.put(unresolved, output);
        return yes;
      },
    });
    const status = outcome === 'unknown' ? 'unknown' : 'succeeded';
    const receiptId = `${req.event.id}:reconcile` as ReceiptId;
    store.dispatch({ type: 'ReceiptReceived', flowEventId: req.event.id, receipts: [{ action: read, status, receiptId }] });
    store.dispatch({ type: 'ReconcileResult', action: unresolved, outcome });
  }

  async function onEntry(): Promise<void> {
    const state = store.state();
    if (state.step === RECONCILE) return void (await reconcile());
    if (state.phase !== 'collecting' || state.inflight) return;
    const read = autoRun(store.graph, state);
    const step = indexGraph(store.graph).byId.get(state.step);
    const action = read ?? (step?.kind === 'info' ? step.data_from : undefined);
    if (action) await run(action);
  }

  async function refill(): Promise<void> {
    for (const action of Object.keys(store.state().receipts)) {
      const args = argsFor(action);
      if (!args?.ok) continue;
      const out = await queue.enqueue({ flow: store.graph.flow, step: store.state().step, action, args: args.args });
      if (out.receipt.status === 'succeeded' && out.receipt.output !== undefined && refusal(out.receipt.output) === undefined) data.put(action, out.receipt.output);
    }
  }

  return { run, onEntry, refill, failure: () => lastFailure };
}
