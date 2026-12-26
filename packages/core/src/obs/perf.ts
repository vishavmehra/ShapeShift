// Screen-change timing on the browser's own performance timeline (performance.md §9.1, §9G). A tap is the
// intent, the new screen's h1 taking focus is the end; the measure `ss:change:<step>` is the number the p95
// budget (SHIPPED_CHANGE_BUDGET_MS) is judged on. Names and numbers only (R6): the id is a counter this
// module makes, the step is a flow step id (a closed pattern, never typed text), no field value or copy.
// The shell calls these two functions; the trace span `ss.screen` (obs/spans.ts) stays the shell's to open.
//
// VERIFY IN BROWSER: performance.mark / measure(name, startMark, endMark) / clearMarks / clearMeasures, and the
// return value of mark and measure (a PerformanceEntry), exist in Chromium, Firefox and WebKit (User Timing L2).

/** The slice of `Performance` this module uses, so a test can hand in a fake. */
export interface PerfLike {
  mark(name: string): unknown;
  measure(name: string, start: string, end: string): { readonly duration: number } | undefined;
  clearMarks(name?: string): void;
  clearMeasures(name?: string): void;
}

export interface PerfMarks {
  /** A tap happened. Returns the id to give `markFocused`. */
  markIntent(): string;
  /** The new screen's h1 has focus. Returns the change in ms, or null if no intent was marked or the timeline refused. */
  markFocused(id: string, stepId: string): number | null;
  /** The screen for this tap never arrived (dropped, stale): remove its mark so none is left behind. */
  drop(id: string): void;
}

export const INTENT_PREFIX = 'ss:intent:';
export const FOCUSED_PREFIX = 'ss:focused:';
export const CHANGE_PREFIX = 'ss:change:';
/** A flow step id: lower-case words joined by `_` or `-`. Anything else is measured as `other`, never copied into a name. */
const STEP = /^[a-z][a-z0-9_-]{0,63}$/;
const OTHER = 'other';

const quiet = <T>(fn: () => T): T | null => {
  try {
    return fn();
  } catch {
    return null; // a missing or refusing timeline never breaks a screen change
  }
};

/** `perf` is the page's timeline by default; `null` is "there is none" (a worker without one, a test). */
export function createPerfMarks(perf: PerfLike | null = (globalThis.performance as PerfLike | undefined) ?? null): PerfMarks {
  let counter = 0;
  const open = new Set<string>();
  return {
    markIntent() {
      counter += 1;
      const id = String(counter);
      if (perf !== null) {
        quiet(() => perf.mark(`${INTENT_PREFIX}${id}`));
        open.add(id);
      }
      return id;
    },
    drop(id) {
      if (perf === null || !open.delete(id)) return;
      quiet(() => perf.clearMarks(`${INTENT_PREFIX}${id}`));
    },
    markFocused(id, stepId) {
      if (perf === null || !open.delete(id)) return null;
      const step = STEP.test(stepId) ? stepId : OTHER;
      const name = `${CHANGE_PREFIX}${step}`;
      return quiet(() => {
        perf.mark(`${FOCUSED_PREFIX}${id}`);
        perf.clearMeasures(name); // one measure per step, so a long session cannot grow the timeline
        const m = perf.measure(name, `${INTENT_PREFIX}${id}`, `${FOCUSED_PREFIX}${id}`);
        perf.clearMarks(`${INTENT_PREFIX}${id}`);
        perf.clearMarks(`${FOCUSED_PREFIX}${id}`);
        return m === undefined ? null : Math.round(m.duration);
      });
    },
  };
}

/** The page's own timeline: what the shell calls. */
export const perfMarks: PerfMarks = createPerfMarks();
