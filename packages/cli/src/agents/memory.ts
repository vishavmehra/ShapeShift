// The limited-memory agent and the sequential screen-reader agent (testing.md section 9). Both are exact counts:
// no draws, so one answer per layout.
//
// Memory: the person holds `k` facts between screens. A fact is one answer given on an earlier screen of the same
// step. The plan does not say whether a later screen shows an answer back, so the model assumes it does not (the
// worst case). Each fact beyond `k` when a screen is left is forgotten, and costs a re-read: one screen back and a
// hit (`a + SCREEN_COST_MS`). A run completes unaided only when nothing was forgotten (the doc's "completion").
// Reader: a person who reads in order meets every stop on a screen up to its button: the heading, a live hold's
// two rows, and each field with its options (a review group counts its lines). Steps are counted, not timed: the
// docs give no time per stop.
import { SCREEN_COST_MS } from '../../../core/src/config/thresholds';
import type { ChunkParams, FieldMetric } from '../../../core/src/layout/chunk';
import { SEARCH } from '../search/config';

export interface MemoryRun {
  readonly ms: number;
  readonly completed: boolean;
  readonly rereads: number;
}

export function memoryRun(pages: readonly (readonly FieldMetric[])[], p: ChunkParams, k: number): MemoryRun {
  let carried = 0;
  let rereads = 0;
  for (const page of pages.slice(0, -1)) {
    carried += page.length;
    rereads += Math.max(0, carried - k);
  }
  return { ms: rereads * (p.a + SCREEN_COST_MS), completed: rereads === 0, rereads };
}

/** Stops a linear reader passes to finish the step: per screen, the heading, hold rows, every field, the button. */
export function readerSteps(pages: readonly (readonly FieldMetric[])[], held: boolean): number {
  return pages.reduce((n, page) => n + SEARCH.headingRows + (held ? SEARCH.holdRows : 0) + page.reduce((s, m) => s + Math.max(m.rows, 1 + m.options), 0) + 1, 0);
}
