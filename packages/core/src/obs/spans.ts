// Trace spans on the runtime bus (architecture.md §13). Names and timings only: each span has a
// fixed allow-list of attribute names, and a value survives only if it is a finite number, a
// boolean or an identifier-shaped string. Text, profile and ability values cannot pass (R6).
// The bus adds `durationMs` itself on end(); nothing here reads a clock.

// VERIFY IN RUNTIME: TraceBus start(kind, fields) -> id, end(id, fields), note(kind, fields)
// (trace.js:21-47, unchanged A to H; seams.txt §3.12). start/end/note accept any kind string.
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
  'ss.turn': ['alias', 'tokensIn', 'tokensOut', 'outcome'],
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

/** Identifier-shaped: no spaces, no `@`, at most 64 characters. A sentence cannot pass. */
const SAFE_STRING = /^[\w.:-]{1,64}$/;

function clean(name: SpanName, attrs: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of SPAN_ATTRS[name]) {
    const v = attrs[key];
    const ok =
      (typeof v === 'number' && Number.isFinite(v)) ||
      typeof v === 'boolean' ||
      (typeof v === 'string' && SAFE_STRING.test(v));
    if (ok) out[key] = v;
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
export function createSpans(trace: unknown): Spans {
  const t = trace as Partial<RuntimeTrace> | null | undefined;
  if (!t || typeof t.start !== 'function' || typeof t.end !== 'function') return NO_SPANS;
  const bus = t as RuntimeTrace;
  return {
    start(name, attrs = {}) {
      let id: string | undefined;
      quiet(() => {
        id = bus.start(name, clean(name, attrs));
      });
      return {
        end(endAttrs = {}) {
          quiet(() => {
            if (id !== undefined) bus.end(id, clean(name, endAttrs));
          });
        },
      };
    },
    note(name, attrs = {}) {
      quiet(() => bus.note(name, clean(name, attrs)));
    },
  };
}
