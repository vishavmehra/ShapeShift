// Screen-change timing as a shell extension (performance.md §9.1). `onScreenStart` is the tap: a screen is about to be
// built and audited while the old one is still shown. `onScreen` is the end: the new screen is committed and its h1 has
// focus, in the same task. The time between them is `ss:change:<step>` on the browser's Performance timeline, the number
// the p95 budget is judged on (tests/perf). The first screen of a visit is measured the same way: its number is the
// build, audit and focus of that screen, not a tap.
// The extension only reads the step id (a closed pattern, checked in obs/perf.ts); it never reads `root`, the plan or the
// words of a screen, so no answer, typed value or copy reaches a mark name (R6). It never moves focus (R7).
import { perfMarks } from '../../obs/perf';
import type { PerfMarks } from '../../obs/perf';
import type { ScreenShown, ShellExtension } from '../extensions';

/** One extension over a given timeline: `perfExtension` below uses the page's own, a test hands in a fake. */
export function createPerfExtension(marks: PerfMarks): ShellExtension {
  let pending: string | null = null;
  return {
    onScreenStart() {
      if (pending !== null) marks.drop(pending); // the screen before it was dropped or went stale: nothing to measure
      pending = marks.markIntent();
    },
    onScreen(screen: ScreenShown) {
      if (pending === null) return; // a screen without a start (registered late): not measured
      const id = pending;
      pending = null;
      marks.markFocused(id, screen.step);
    },
    onBoot() {
      return () => {
        if (pending !== null) marks.drop(pending);
        pending = null;
      };
    },
  };
}

export const perfExtension: ShellExtension = createPerfExtension(perfMarks);
