// Trace spans on the runtime bus (architecture.md §13). Names and timings only (R6). Each span has
// a fixed allow-list of attribute names, and every value is checked against a CLOSED set for that
// attribute: class ids, plan sources, effects, outcomes, tiers and reasons are enumerated below,
// `action` must be a name the runtime registered, `step` a step the flow knows, `planHash` a full
// 64-digit hash, counts non-negative integers. Anything else is dropped, so a preset id, a phone
// number, a name or a sentence cannot reach the bus, even if it looks like an identifier (S3-12).
// The bus adds `durationMs` itself on end(); nothing here reads a clock.
import { CLASS_IDS } from '../types/derived';
import { EFFECT_LEVELS } from '../types/effects';
import { PLAN_SOURCES } from '../types/screen-plan';

// Proven by tests/e2e/seams.spec.ts (a): TraceBus start(kind, fields) -> id, end(id, fields),
// note(kind, fields) (seams.txt §3.12). start/end/note accept any kind string.
interface RuntimeTrace {
  start(kind: string, fields?: Readonly<Record<string, unknown>>): string;
  end(id: string, fields?: Readonly<Record<string, unknown>>): void;
  note(kind: string, fields?: Readonly<Record<string, unknown>>): void;
}

/** Attribute names each span may carry. Never arguments, field values, DOM or model text. */
export const SPAN_ATTRS = {
  'ss.screen': ['step', 'class', 'source'],
  'ss.audit': ['planHash', 'violations'],
  'ss.action': ['action', 'effect', 'outcome'],
  'ss.turn': ['alias', 'tokensIn', 'tokensOut', 'outcome', 'prompt'],
  'ss.fallback': ['tier', 'reason'],
} as const;

export type SpanName = keyof typeof SPAN_ATTRS;
export type SpanAttrs<N extends SpanName> = {
  readonly [K in (typeof SPAN_ATTRS)[N][number]]?: string | number | boolean;
};
export interface SpanHandle<N extends SpanName> {
  end(attrs?: SpanAttrs<N>): void;
}
export interface Spans {
  start<N extends SpanName>(name: N, attrs?: SpanAttrs<N>): SpanHandle<N>;
  /** A point-in-time event with no duration. */
  note<N extends SpanName>(name: N, attrs?: SpanAttrs<N>): void;
}

/** The closed value sets. Keep in step with the ports (a test checks the outcome list). */
export const SPAN_VALUES = {
  class: CLASS_IDS as readonly string[],
  source: PLAN_SOURCES as readonly string[],
  effect: EFFECT_LEVELS as readonly string[],
  // receipt statuses, then the port's receipt codes (ports/direct-action-port.ts), then turn outcomes
  outcome: [
    'succeeded', 'unknown', 'not_started', 'cancelled', 'error',
    'NOT_READY', 'PREPARE_FAILED', 'CONFIRM_FAILED', 'CONFIRM_BYPASSED', 'EXECUTE_FAILED', 'FIRST_FAILED',
    'completed', 'failed', 'abandoned',
  ] as readonly string[],
  alias: ['ss-concierge', 'ss-writer', 'ss-planner'] as readonly string[], // proxy ALIAS_NAMES
  // `runtime-default`, `consent` and `guard` are the ports' tiers; the rest are architecture §11.
  tier: [
    'runtime-default', 'consent', 'guard', 'model-integrity', // a model file failed its pin: the feature stays off (models.md section 6)
    'T-full', 'T-no-models', 'T-no-signatures', 'T-no-webgpu', 'T-no-peer', 'T-engine-error',
  ] as readonly string[],
  reason: [
    'confirm_presenter_error', 'consent_presenter_error', 'request_vetoed', 'request_too_long',
    'confirm_bypassed', 'foreign_origin', 'stale_turn', 'model_write', 'copy_key_missing',
  ] as readonly string[],
};

/** Registries the caller owns. Without one, `action` / `step` are dropped (fail closed). */
export interface SpanRegistry {
  readonly actions?: { has(name: string): boolean };
  readonly steps?: { has(name: string): boolean };
  /** The prompt labels the site shipped ("concierge v3": a name and a version, never the prompt's words). Without it, `prompt` is dropped (T-645). */
  readonly prompts?: { has(label: string): boolean };
}

const HASH = /^[0-9a-f]{64}$/;
const COUNT = new Set(['violations', 'tokensIn', 'tokensOut']);

function allowed(key: string, v: unknown, known: SpanRegistry): boolean {
  if (COUNT.has(key)) return typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
  if (typeof v !== 'string') return false; // no other attribute is a number or a boolean
  switch (key) {
    case 'action': return known.actions?.has(v) === true;
    case 'step': return known.steps?.has(v) === true;
    case 'prompt': return known.prompts?.has(v) === true;
    case 'planHash': return HASH.test(v);
    default: return (SPAN_VALUES as Record<string, readonly string[]>)[key]?.includes(v) === true;
  }
}

function clean(
  name: SpanName,
  attrs: Readonly<Record<string, unknown>>,
  known: SpanRegistry,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of SPAN_ATTRS[name]) {
    const v = attrs[key];
    if (allowed(key, v, known)) out[key] = v;
  }
  return out;
}

const quiet = (fn: () => void): void => {
  try {
    fn(); // architecture.md §7: trace-port drops silently on error
  } catch {
    /* dropped */
  }
};

export const NO_SPANS: Spans = {
  start: () => ({ end: () => undefined }),
  note: () => undefined,
};

/** `trace` is `boot().trace`. Anything without start/end/note gives the no-op. */
export function createSpans(trace: unknown, known: SpanRegistry = {}): Spans {
  const t = trace as Partial<RuntimeTrace> | null | undefined;
  if (!t || typeof t.start !== 'function' || typeof t.end !== 'function') return NO_SPANS;
  const bus = t as RuntimeTrace;
  return {
    start(name, attrs = {}) {
      let id: string | undefined;
      quiet(() => {
        id = bus.start(name, clean(name, attrs, known));
      });
      return {
        end(endAttrs = {}) {
          quiet(() => {
            if (id !== undefined) bus.end(id, clean(name, endAttrs, known));
          });
        },
      };
    },
    note(name, attrs = {}) {
      quiet(() => bus.note(name, clean(name, attrs, known)));
    },
  };
}
