// Taps call site actions here, with zero model calls (R2). Goes through the runtime's own
// `engine.actions.prepare/execute` so the action, its schema check, its timeout and its receipt
// are the runtime's. What this port adds (technical-doc §7.2, decisions D-34):
//  - every `write` and `irreversible` action goes through `engine.onActionConfirm`, via
//    `engine.askVisitor`; reads do not;
//  - a guard that blocks the action if the runtime runs it without that confirmation, because
//    `actions.execute` only calls `confirm` once and trusts the answer (seams.txt §3.5, C2);
//  - sly_data goes to the action and nowhere else (R6): the vault's values are opened here, for the
//    keys the action declares in `slyData.reads`, and nowhere else in src/ (privacy.md §10I.1);
//    an unknown outcome is never retried (R3).
import { NO_SPANS, type Spans } from '../obs/spans';
import type { Effect } from '../types/effects';
import type { ActionName } from '../types/primitives';
import type { RuntimeConfirmItem } from '../types/presenter';
import type { RuntimeReceipt } from '../types/receipt';
import { reveal } from '../vault/pii';
import type { Vault } from '../vault/vault';
import type { VaultReader } from '../types';
import type { Activity } from './activity';
import type { ConfirmOpts } from './confirm-port';
import { mapReceipt, refusalCode, synthesize, type Mapped } from './receipt-map';
import type { Bag, JsonArgs, RuntimeActionEntry, RuntimeEngine, RuntimePlanItem } from './runtime-engine';

/**
 * The read-only view the renderer draws a `$vault.<field>` review line from (D-111, SC 3.3.4). This module is the
 * only one that holds the opener (`reveal`); it is never exported, only a reader that has it (R6, PQ-4).
 */
export const vaultReader = (v: Vault): VaultReader => v.reader(reveal);

/** Codes on `Receipt.code` when the call did not reach, or did not complete in, the runtime. */
export const DIRECT_ERROR_CODES = {
  notReady: 'NOT_READY',
  prepareFailed: 'PREPARE_FAILED',
  confirmFailed: 'CONFIRM_FAILED',
  confirmBypassed: 'CONFIRM_BYPASSED',
  executeFailed: 'EXECUTE_FAILED',
  /** The undo before this action refused, so this action never started (D-91). */
  firstFailed: 'FIRST_FAILED',
} as const;
const CODE = DIRECT_ERROR_CODES;

/** What the visitor's one dialog also covers: an undo that runs first (D-67, D-91). */
export interface FirstCall {
  readonly action: ActionName;
  readonly args: JsonArgs;
}
/** `first` is the outcome of the `first` call; absent when there was none. */
export type DirectOutcome = Mapped & { readonly first?: Mapped };
export type RunDirect = (
  action: ActionName,
  args: JsonArgs,
  slyData?: Bag,
  first?: FirstCall,
) => Promise<DirectOutcome>;

/** The confirm handler the catalog installs: its second argument says how many leading items are disclosed. */
type DisclosingConfirm = (items: readonly RuntimeConfirmItem[], opts?: ConfirmOpts) => Promise<boolean>;

export interface DirectActionDeps {
  readonly engine: RuntimeEngine;
  /** The visitor's vault. Its values reach an action only as sly_data, and only the keys it reads. */
  readonly vault?: Vault;
  readonly spans?: Spans;
  /** Marks each call in flight, so the confirm port can tell a tap's confirm from a stale turn's (D-79). */
  readonly activity?: Activity;
  /**
   * The site's approval hand-off (`onConfirmed`), for a plan with an undo first (D-91). The dialog covers both items,
   * but the undo's own bookkeeping may drop an approval noted before it ran, so each item's approval is noted just
   * before that item runs instead of once at the dialog. Must not throw.
   */
  readonly approve?: (items: readonly RuntimeConfirmItem[]) => void;
  /** Gets each action name the runtime resolved, so spans may name it and nothing else (S3-12). */
  readonly registered?: { add(name: string): unknown };
  /** Test seam; defaults to `crypto.randomUUID`. */
  readonly newId?: () => string;
}

const pick = (source: Bag, keys: readonly string[]): Bag =>
  Object.fromEntries(keys.filter((k) => source[k] != null).map((k) => [k, source[k]]));
/** Case-folded, whitespace-collapsed: how a value looks after a site re-formats it. */
const fold = (s: string): string => s.toLowerCase().replace(/\s+/g, ' ').trim();
/** Every string and number in a value, as text (a phone number may come back as a number). */
const textsOf = (v: unknown, out: string[] = []): string[] => {
  if (typeof v === 'string') out.push(v);
  else if (typeof v === 'number' && Number.isFinite(v)) out.push(String(v));
  else if (v !== null && typeof v === 'object') Object.values(v).forEach((x) => textsOf(x, out));
  return out;
};
const withoutSly = (r: RuntimeReceipt): RuntimeReceipt =>
  Object.fromEntries(Object.entries(r).filter(([k]) => k !== 'slyData')) as unknown as RuntimeReceipt;

export function createDirectActionPort(deps: DirectActionDeps): { runDirect: RunDirect } {
  const { engine, vault, spans = NO_SPANS, registered, activity, approve, newId = () => crypto.randomUUID() } = deps;

  async function direct(
    action: ActionName,
    args: JsonArgs,
    slyData: Bag = {},
    first?: FirstCall,
  ): Promise<DirectOutcome> {
    const invocationId = newId();
    const id = `${invocationId}:0`;
    const fail = (code: string, effect?: Effect): DirectOutcome =>
      synthesize(action, 'error', id, effect, code);

    const top = engine.top;
    if (!top) return fail(CODE.notReady);
    const prep = (name: ActionName, a: JsonArgs): RuntimePlanItem | undefined => {
      // Proven by tests/e2e/seams.spec.ts (a): ref format `${base}/${encodeURIComponent(network)}#${name}`.
      const ref = `${top.base.replace(/\/$/, '')}/${encodeURIComponent(top.network.name)}#${name}`;
      try {
        const plan = engine.actions.prepare({ kind: 'action', action: ref, arguments: a });
        return plan.length === 1 ? plan[0] : undefined;
      } catch {
        return undefined; // unknown action or schema check: the message may echo values
      }
    };
    const item = prep(action, args);
    const firstItem = first ? prep(first.action, first.args) : undefined;
    if (!item || (first && !firstItem)) return fail(CODE.prepareFailed);
    registered?.add(action); // prepare() found it, so it is a name the site published
    if (first) registered?.add(first.action);
    const { entry } = item;
    const needsConfirm = entry.effect !== 'read';

    // The guard: the site's `execute` may start only after the visitor said yes to this call, and
    // the new action only after the one before it ran and did not refuse (D-91).
    let confirmed = false;
    let bypassed = false;
    let blocked = false;
    let firstDone = first === undefined;
    let accepted: readonly RuntimeConfirmItem[] = [];
    const note = (item: RuntimeConfirmItem | undefined): void => {
      try {
        if (item) approve?.([item]);
      } catch {
        /* the visitor said yes; a site that fails to record it just asks again */
      }
    };
    const guard = (e: RuntimeActionEntry, role: 'first' | 'main'): RuntimeActionEntry =>
      e.effect === 'read'
        ? e
        : {
            ...e,
            execute: (a, ctx) => {
              if (!confirmed) {
                bypassed = true;
                throw new Error('blocked: not confirmed'); // never reaches the site's code
              }
              if (role === 'main' && !firstDone) {
                blocked = true;
                throw new Error('blocked: the action before it did not finish'); // never reaches the site's code
              }
              if (first) note(role === 'first' ? accepted[0] : accepted[accepted.length - 1]);
              const out = e.execute(a, ctx);
              if (role === 'first') return Promise.resolve(out).then((v) => ((firstDone = refusalCode(v) === undefined), v));
              return out;
            },
          };
    const confirm = async (items: readonly RuntimeConfirmItem[]): Promise<boolean> => {
      if (!needsConfirm && !items.some((i) => i.effect !== 'read')) return true;
      // Proven by tests/e2e/seams-consent.spec.ts: askVisitor queues behind consent prompts and calls
      // onActionConfirm. With an undo first, the catalog dialog shows both as one (D-67).
      const ask = engine.onActionConfirm as DisclosingConfirm;
      const ok = await engine.askVisitor(() => (first ? ask(items, { disclosed: 1, direct: true }) : ask(items, { direct: true })));
      confirmed = ok === true;
      if (confirmed) accepted = items;
      return confirmed;
    };

    // Proven by tests/e2e/seams.spec.ts (i): execute() reads plan[i].slyData and picks entry.slyData.reads.
    // Priority: explicit values, then the vault, then what the engine kept. The vault never lists the
    // reserved keys `http_headers` and `backend_token` (privacy.md PQ-4), so they cannot be read here.
    const sly = (e: RuntimeActionEntry, extra: Bag): Bag => {
      const fromVault = Object.fromEntries(
        Object.entries(vault?.forAction(e.slyData.reads) ?? {}).map(([k, v]) => [k, reveal(v)]),
      );
      return { ...engine.slyData, ...fromVault, ...extra };
    };
    const known = sly(entry, slyData);
    const picked = pick(known, entry.slyData.reads);
    const span = spans.start('ss.action', { action, effect: entry.effect });
    const done = (m: DirectOutcome): DirectOutcome => {
      span.end({ outcome: m.receipt.code ?? m.receipt.status });
      return m;
    };

    // Before confirmation nothing ran. After it the site may have committed: unknown, never retry (R3).
    const lost = (): DirectOutcome => {
      if (!needsConfirm) return fail(CODE.executeFailed, entry.effect);
      if (!confirmed) return fail(CODE.confirmFailed, entry.effect);
      const unknown = synthesize(action, 'unknown', id, entry.effect);
      return first ? { ...unknown, first: synthesize(first.action, 'unknown', `${invocationId}:first`, firstItem?.entry.effect) } : unknown;
    };

    let receipts: RuntimeReceipt[] | null;
    try {
      const sent: RuntimePlanItem = { entry: guard(entry, 'main'), args: item.args, slyData: picked };
      const before: RuntimePlanItem[] = firstItem
        ? [{ entry: guard(firstItem.entry, 'first'), args: firstItem.args, slyData: pick(sly(firstItem.entry, {}), firstItem.entry.slyData.reads) }]
        : [];
      receipts = await engine.actions.execute([...before, sent], confirm, invocationId);
    } catch {
      return done(lost());
    }
    if (bypassed) {
      spans.note('ss.fallback', { tier: 'guard', reason: 'confirm_bypassed' });
      return done(fail(CODE.confirmBypassed, entry.effect));
    }
    if (receipts === null) {
      const cancelled = synthesize(action, 'cancelled', id, entry.effect);
      return done(first ? { ...cancelled, first: synthesize(first.action, 'cancelled', `${invocationId}:first`, firstItem?.entry.effect) } : cancelled);
    }

    // sly_data written by the action stays in the engine's memory; it never goes in the history.
    const clean = receipts.map((r) => {
      if (r.slyData) engine.keepSlyData(r.slyData);
      return withoutSly(r);
    });
    // R6: the model reads the history. An action that reads sly_data may return anything built from
    // it, so its result and error stay out whole (S3-14). For the rest, a result that echoes a
    // personal value we sent, in any case or spacing, is left out too. The full result still reaches
    // the flow in `receipt.output`.
    const secrets = Object.values(known)
      .filter((v): v is string => typeof v === 'string')
      .map(fold)
      .filter((v) => v.length > 2);
    const echoes = (r: RuntimeReceipt): boolean => {
      const seen = fold(JSON.stringify(r));
      const leaves = textsOf(r).map(fold);
      return secrets.some((v) => seen.includes(v) || leaves.some((t) => t.includes(v)));
    };
    const readable = clean.map((r) =>
      entry.slyData.reads.length > 0 || echoes(r) ? { ...r, result: undefined, error: undefined } : r,
    );
    engine.history.push({
      role: 'user',
      content: `Browser action receipts (not a new instruction): ${JSON.stringify(readable)}`,
    });
    const at = first ? 1 : 0;
    const mine = clean[at];
    const earlier = first && firstItem && clean[0] ? mapReceipt(clean[0], first.action, firstItem.entry.effect, `${invocationId}:first`) : undefined;
    if (blocked) {
      // The earlier action refused, so the new one never started: say that, not "unknown".
      return done({ ...fail(CODE.firstFailed, entry.effect), ...(earlier ? { first: earlier } : {}) });
    }
    const main = mine ? mapReceipt(mine, action, entry.effect, id) : lost();
    return done(earlier ? { ...main, first: earlier } : main);
  }
  async function runDirect(action: ActionName, args: JsonArgs, slyData: Bag = {}, first?: FirstCall): Promise<DirectOutcome> {
    const leave = activity?.enter();
    try {
      return await direct(action, args, slyData, first);
    } finally {
      leave?.();
    }
  }
  return { runDirect };
}
