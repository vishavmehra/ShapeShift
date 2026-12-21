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

// VERIFY IN RUNTIME: registry entry fields (actions.js:96-115 @59efd72, seams.txt §3.3).
export interface RuntimeActionEntry {
  readonly ref: string;
  readonly name: string;
  readonly effect: Effect;
  readonly slyData: { readonly reads: readonly string[]; readonly writes: readonly string[] };
  readonly execute: (args: JsonArgs, ctx: Bag) => unknown;
}

// VERIFY IN RUNTIME: prepare() returns `[{ entry, args }]`; the caller puts `slyData` on the
// item before execute() (actions.js:151-161, :162-195; seams.txt §3.4, §3.5).
export interface RuntimePlanItem {
  readonly entry: RuntimeActionEntry;
  readonly args: JsonArgs;
  readonly slyData?: Bag;
}

// VERIFY IN RUNTIME: stream events (execution-stream.js; seams.txt §3.11). Only these fields.
export interface RuntimeStreamEvent {
  readonly type: string;
  readonly visibility?: string;
  /** Present on `turn.completed`. */
  readonly result?: unknown;
}
export interface RuntimeTurnStream extends AsyncIterable<RuntimeStreamEvent> {
  /** False when the turn already closed; the caller then starts a normal follow-up turn. */
  steer(text: string): boolean;
}

// VERIFY IN RUNTIME: Engine fields and methods (engine.js:121-142, :167, :560; seams.txt §3.2, §3.8, §3.11).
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
