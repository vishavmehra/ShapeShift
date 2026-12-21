// Structural shape of the runtime objects the ports touch. The ports never import runtime files
// (the site loads the runtime; `attachRuntime` receives the objects), so this file is the one
// place that says what we rely on. Every field is source-confirmed at pin 59efd72 (seams.txt),
// none is browser-proven yet.
import type { Effect } from '../types/effects';
import type { JsonValue } from '../types/primitives';
import type {
  RuntimeConfirmHandler,
  RuntimeConfirmItem,
  RuntimeConsentHandler,
} from '../types/presenter';
import type { RuntimeReceipt } from '../types/receipt';

/** Plain object of values; sly_data and action arguments. */
export type Bag = Readonly<Record<string, unknown>>;
export type JsonArgs = Readonly<Record<string, JsonValue>>;

// Proven by tests/e2e/seams.spec.ts (a): registry entry fields (seams.txt §3.3).
export interface RuntimeActionEntry {
  readonly ref: string;
  readonly name: string;
  readonly effect: Effect;
  readonly slyData: { readonly reads: readonly string[]; readonly writes: readonly string[] };
  readonly execute: (args: JsonArgs, ctx: Bag) => unknown;
}

// Proven by tests/e2e/seams.spec.ts (a), (i): prepare() returns `[{ entry, args }]`; the caller puts
// `slyData` on the item before execute() (seams.txt §3.4, §3.5).
export interface RuntimePlanItem {
  readonly entry: RuntimeActionEntry;
  readonly args: JsonArgs;
  readonly slyData?: Bag;
}

// Proven by tests/e2e/seams.spec.ts (f): streamTurn returns an async iterable of events (seams.txt §3.11).
// VERIFY IN RUNTIME: the `visibility` values (execution-stream.js); only these fields are read.
export interface RuntimeStreamEvent {
  readonly type: string;
  readonly visibility?: string;
  /** Present on `turn.completed`. */
  readonly result?: unknown;
}
export interface RuntimeTurnStream extends AsyncIterable<RuntimeStreamEvent> {
  /** False when the turn already closed; the caller then starts a normal follow-up turn. */
  steer(text: string): boolean;
  /**
   * Stops the turn. The runtime at the pin has no such method (scratchpad/upstream-turn-cancel.md),
   * so it is optional and called only when present.
   * VERIFY IN RUNTIME: an upstream `stream.cancel()` or an `AbortSignal` option, if one is added.
   */
  cancel?(): void;
}

// Proven by tests/e2e/seams.spec.ts (a): Engine fields and methods (seams.txt §3.2, §3.8, §3.11).
export interface RuntimeEngine {
  /** Set by boot() (index.js:66 awaits loadTop). */
  readonly top: { readonly base: string; readonly network: { readonly name: string } } | null;
  readonly slyData: Bag;
  readonly history: { role: string; content: string }[];
  onActionConfirm: RuntimeConfirmHandler;
  onConsent: RuntimeConsentHandler | null;
  askVisitor<T>(ask: () => Promise<T>, composition?: unknown): Promise<T>;
  keepSlyData(upstream: Bag): unknown;
  readonly actions: {
    prepare(
      component: { kind: 'action'; action: string; arguments: JsonArgs },
      values?: Bag,
    ): RuntimePlanItem[];
    execute(
      plan: readonly RuntimePlanItem[],
      confirm: (items: readonly RuntimeConfirmItem[]) => Promise<boolean>,
      invocationId: string,
    ): Promise<RuntimeReceipt[] | null>;
  };
  streamTurn(text: string, options?: { slyData?: Bag; interaction?: unknown }): RuntimeTurnStream;
}

const isFn = (v: unknown): boolean => typeof v === 'function';
const field = (o: unknown, k: string): unknown =>
  typeof o === 'object' && o !== null ? (o as Record<string, unknown>)[k] : undefined;

/** Names of the seams `engine` lacks. Empty means it has every field the ports call. */
export function missingSeams(engine: unknown): string[] {
  const need: readonly [string, boolean][] = [
    ['actions.prepare', isFn(field(field(engine, 'actions'), 'prepare'))],
    ['actions.execute', isFn(field(field(engine, 'actions'), 'execute'))],
    ['askVisitor', isFn(field(engine, 'askVisitor'))],
    ['keepSlyData', isFn(field(engine, 'keepSlyData'))],
    ['streamTurn', isFn(field(engine, 'streamTurn'))],
    ['history', Array.isArray(field(engine, 'history'))],
    ['onActionConfirm', isFn(field(engine, 'onActionConfirm'))],
  ];
  return need.filter(([, ok]) => !ok).map(([name]) => name);
}
