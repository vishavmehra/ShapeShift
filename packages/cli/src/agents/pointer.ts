// The imprecise-pointer agent (testing.md section 9). It walks a step's targets in order, the way `screenCost` does:
// a screen starts at the top, each field is one hit at the middle of its rows, then the screen's button. Time to a target
// is Fitts: a + b log2(D / W + 1). The click lands at the target's centre plus Gaussian noise (sigma px): inside the target
// is a hit; inside a neighbour (one pitch away) is a wrong activation that costs an undo hit; elsewhere is a miss. An agent
// gives up after `triesPerTarget` attempts at one target: the run did not complete.
// ponytail: one axis (the targets are stacked and as wide as the screen). The head pointer is its own agent (head.ts).
import type { ChunkParams, FieldMetric } from '../../../core/src/layout/chunk';
import { AGENTS } from '../search/config';
import { normal } from './draws';
import type { Draws } from './draws';

export interface Run {
  readonly ms: number;
  readonly completed: boolean;
  /** Clicks or dwells that did not hit their target. */
  readonly misses: number;
  /** Of those, the ones that activated a neighbour. */
  readonly wrong: number;
}

interface Hit {
  /** Distance from the top of its screen to the target's centre, px. */
  readonly centrePx: number;
  /** First hit of a screen: the pointer starts at the top. */
  readonly first: boolean;
}

/** The hits of a step in order, from its screens (each a list of field metrics). */
export function hitsOf(pages: readonly (readonly FieldMetric[])[], p: ChunkParams): Hit[] {
  const pitch = p.widthPx + p.gapPx;
  return pages.flatMap((page) => {
    let rows = 0;
    const out: Hit[] = page.map((m, i) => {
      const hit = { centrePx: (rows + m.rows / 2) * pitch, first: i === 0 };
      rows += m.rows;
      return hit;
    });
    return [...out, { centrePx: (rows + 0.5) * pitch, first: page.length === 0 }];
  });
}

export const fitts = (p: ChunkParams, distance: number): number => p.a + p.b * Math.log2(Math.abs(distance) / p.widthPx + 1);

export function pointerRun(hits: readonly Hit[], p: ChunkParams, draws: Draws, trial: number, sigmaPx: number): Run {
  const half = p.widthPx / 2;
  const pitch = p.widthPx + p.gapPx;
  let ms = 0;
  let misses = 0;
  let wrong = 0;
  let at = 0;
  for (const [i, hit] of hits.entries()) {
    if (hit.first) at = 0;
    let done = false;
    let distance = hit.centrePx - at;
    for (let attempt = 0; attempt < AGENTS.triesPerTarget && !done; attempt += 1) {
      const offset = sigmaPx * normal(draws, trial, i, attempt, 0);
      ms += fitts(p, distance);
      at = hit.centrePx + offset;
      distance = offset;
      if (Math.abs(offset) <= half) done = true;
      else {
        misses += 1;
        if (Math.abs(Math.abs(offset) - pitch) <= half) {
          wrong += 1;
          ms += fitts(p, pitch); // undo the wrong activation
        }
      }
    }
    if (!done) return { ms, completed: false, misses, wrong };
  }
  return { ms, completed: true, misses, wrong };
}
