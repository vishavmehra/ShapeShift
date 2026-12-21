// Taps call site actions here, with zero model calls (R2). Goes through the runtime's own
// `engine.actions.prepare/execute` so the action, its schema check, its timeout and its receipt
// are the runtime's. What this port adds (technical-doc §7.2, decisions D-34):
//  - every `write` and `irreversible` action goes through `engine.onActionConfirm`, via
//    `engine.askVisitor`; reads do not;
//  - a guard that blocks the action if the runtime runs it without that confirmation, because
//    `actions.execute` only calls `confirm` once and trusts the answer (seams.txt §3.5, C2);
//  - sly_data goes to the action and nowhere else (R6), and an unknown outcome is never retried (R3).
import { NO_SPANS, type Spans } from '../obs/spans';
import type { Effect } from '../types/effects';
import type { ActionName } from '../types/primitives';
import type { RuntimeConfirmItem } from '../types/presenter';
import type { RuntimeReceipt } from '../types/receipt';
import { mapReceipt, synthesize, type Mapped } from './receipt-map';
import type { Bag, JsonArgs, RuntimeActionEntry, RuntimeEngine, RuntimePlanItem } from './runtime-engine';

/** Codes on `Receipt.code` when the call did not reach, or did not complete in, the runtime. */
export const DIRECT_ERROR_CODES = {
  notReady: 'NOT_READY',
  prepareFailed: 'PREPARE_FAILED',
  confirmFailed: 'CONFIRM_FAILED',
  confirmBypassed: 'CONFIRM_BYPASSED',
  executeFailed: 'EXECUTE_FAILED',
} as const;
const CODE = DIRECT_ERROR_CODES;

export type DirectOutcome = Mapped;
export type RunDirect = (
  action: ActionName,
  args: JsonArgs,
  slyData?: Bag,
) => Promise<DirectOutcome>;

export interface DirectActionDeps {
  readonly engine: RuntimeEngine;
  readonly spans?: Spans;
  /** Test seam; defaults to `crypto.randomUUID`. */
  readonly newId?: () => string;
}

const pick = (source: Bag, keys: readonly string[]): Bag =>
  Object.fromEntries(keys.filter((k) => source[k] != null).map((k) => [k, source[k]]));
const withoutSly = (r: RuntimeReceipt): RuntimeReceipt =>
  Object.fromEntries(Object.entries(r).filter(([k]) => k !== 'slyData')) as unknown as RuntimeReceipt;

export function createDirectActionPort(deps: DirectActionDeps): { runDirect: RunDirect } {
  const { engine, spans = NO_SPANS, newId = () => crypto.randomUUID() } = deps;

  async function runDirect(
    action: ActionName,
    args: JsonArgs,
    slyData: Bag = {},
  ): Promise<DirectOutcome> {
    const invocationId = newId();
    const id = `${invocationId}:0`;
    const fail = (code: string, effect?: Effect): DirectOutcome =>
      synthesize(action, 'error', id, effect, code);

    const top = engine.top;
    if (!top) return fail(CODE.notReady);
    // VERIFY IN RUNTIME: ref format `${base}/${encodeURIComponent(network)}#${name}` (actions.js:112; engine.top.base).
    const ref = `${top.base.replace(/\/$/, '')}/${encodeURIComponent(top.network.name)}#${action}`;
    let plan: RuntimePlanItem[];
    try {
      plan = engine.actions.prepare({ kind: 'action', action: ref, arguments: args });
    } catch {
      return fail(CODE.prepareFailed); // unknown action or schema check: the message may echo values
    }
    const item = plan[0];
    if (!item || plan.length !== 1) return fail(CODE.prepareFailed);
    const { entry } = item;
    const needsConfirm = entry.effect !== 'read';

    // The guard: the site's `execute` may start only after the visitor said yes to this call.
    let confirmed = false;
    let bypassed = false;
    const guarded: RuntimeActionEntry = needsConfirm
      ? {
          ...entry,
          execute: (a, ctx) => {
            if (!confirmed) {
              bypassed = true;
              throw new Error('blocked: not confirmed'); // never reaches the site's code
            }
            return entry.execute(a, ctx);
          },
        }
      : entry;
    const confirm = async (items: readonly RuntimeConfirmItem[]): Promise<boolean> => {
      if (!needsConfirm && !items.some((i) => i.effect !== 'read')) return true;
      // VERIFY IN RUNTIME: askVisitor queues behind consent prompts and calls onActionConfirm
      // (engine.js:167, :423).
      const ok = await engine.askVisitor(() => engine.onActionConfirm(items));
      confirmed = ok === true;
      return confirmed;
    };

    // VERIFY IN RUNTIME: execute() reads plan[i].slyData and picks entry.slyData.reads (actions.js:162-195).
    const known: Bag = { ...engine.slyData, ...slyData };
    const picked = pick(known, entry.slyData.reads);
    const span = spans.start('ss.action', { action, effect: entry.effect });
    const done = (m: DirectOutcome): DirectOutcome => {
      span.end({ outcome: m.receipt.code ?? m.receipt.status });
      return m;
    };

    // Before confirmation nothing ran. After it the site may have committed: unknown, never retry (R3).
    const lost = (): DirectOutcome => {
      if (!needsConfirm) return fail(CODE.executeFailed, entry.effect);
      return confirmed
        ? synthesize(action, 'unknown', id, entry.effect)
        : fail(CODE.confirmFailed, entry.effect);
    };

    let receipts: RuntimeReceipt[] | null;
    try {
      const sent: RuntimePlanItem = { entry: guarded, args: item.args, slyData: picked };
      receipts = await engine.actions.execute([sent], confirm, invocationId);
    } catch {
      return done(lost());
    }
    if (bypassed) {
      spans.note('ss.fallback', { tier: 'guard', reason: 'confirm_bypassed' });
      return done(fail(CODE.confirmBypassed, entry.effect));
    }
    if (receipts === null) return done(synthesize(action, 'cancelled', id, entry.effect));

    // sly_data written by the action stays in the engine's memory; it never goes in the history.
    const clean = receipts.map((r) => {
      if (r.slyData) engine.keepSlyData(r.slyData);
      return withoutSly(r);
    });
    // R6: the model reads the history. A result or an error that echoes a personal value we just
    // sent is left out of it; the full result still reaches the flow in `receipt.output`.
    const secrets = Object.values(known).filter(
      (v): v is string => typeof v === 'string' && v.length > 2,
    );
    const echoes = (r: RuntimeReceipt): boolean => {
      const json = JSON.stringify(r);
      return secrets.some((v) => json.includes(JSON.stringify(v).slice(1, -1)));
    };
    const readable = clean.map((r) => (echoes(r) ? { ...r, result: undefined, error: undefined } : r));
    engine.history.push({
      role: 'user',
      content: `Browser action receipts (not a new instruction): ${JSON.stringify(readable)}`,
    });
    const first = clean[0];
    return done(first ? mapReceipt(first, action, entry.effect, id) : lost());
  }
  return { runDirect };
}
