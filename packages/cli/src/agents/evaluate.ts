// A layout seen by every regression agent over its sweep (testing.md section 9): the pointer and the head
// pointer at each sigma, the memory agent at each k, the screen reader's step count. `effortMs` of a point is the
// mean time of its runs; a run that gave up also pays the error-free time again (the person starts over), so
// failing is never cheaper than finishing. `excess` is effort over the error-free time `idealMs` (the cost model).
// Not a human outcome: these are modelled limits and say nothing about what people do (glossary, testing 9).
import { screenCost } from '../../../core/src/layout/chunk';
import type { ChunkParams, FieldMetric } from '../../../core/src/layout/chunk';
import { AGENTS, SEARCH } from '../search/config';
import type { Draws } from './draws';
import { memoryRun, readerSteps } from './memory';
import { headRuns } from './head';
import { hitsOf, pointerRun } from './pointer';

export interface SweepPoint {
  /** Sigma in px for the pointers; k for the memory agent. */
  readonly param: number;
  /** Share of runs that completed, 0 to 1. */
  readonly completion: number;
  readonly effortMs: number;
}

export interface Evaluation {
  /** The cost model's time for the layout with no error and no limit, ms. */
  readonly idealMs: number;
  readonly pointer: readonly SweepPoint[];
  readonly head: readonly SweepPoint[];
  readonly memory: readonly SweepPoint[];
  /** Stops a screen reader passes. */
  readonly readerSteps: number;
}

export const sigmaGrid = (): number[] =>
  Array.from({ length: AGENTS.sigmaPoints }, (_, i) => AGENTS.sigmaPx.min + (i * (AGENTS.sigmaPx.max - AGENTS.sigmaPx.min)) / (AGENTS.sigmaPoints - 1));

export const kGrid = (): number[] => Array.from({ length: AGENTS.memoryK.max - AGENTS.memoryK.min + 1 }, (_, i) => AGENTS.memoryK.min + i);

/** Split the metrics of a step into its screens by the sizes of a layout. */
export function pagesOf(metrics: readonly FieldMetric[], sizes: readonly number[]): FieldMetric[][] {
  let at = 0;
  return sizes.map((n) => metrics.slice(at, (at += n)));
}

const mean = (xs: readonly number[]): number => xs.reduce((s, x) => s + x, 0) / xs.length;

export function idealMsOf(pages: readonly (readonly FieldMetric[])[], p: ChunkParams, held: boolean): number {
  const withRows = { ...p, extraRows: (p.extraRows ?? 0) + SEARCH.headingRows + (held ? SEARCH.holdRows : 0) };
  return pages.reduce((s, page) => s + screenCost(page, withRows), 0);
}

export function evaluate(pages: readonly (readonly FieldMetric[])[], p: ChunkParams, draws: Draws, held: boolean): Evaluation {
  const idealMs = idealMsOf(pages, p, held);
  const hits = hitsOf(pages, p);
  const sweep = (param: number, runs: readonly { ms: number; completed: boolean }[]): SweepPoint => ({
    param,
    completion: runs.filter((r) => r.completed).length / runs.length,
    effortMs: mean(runs.map((r) => r.ms + (r.completed ? 0 : idealMs))),
  });
  const trials = Array.from({ length: AGENTS.trials }, (_, t) => t);
  return {
    idealMs,
    pointer: sigmaGrid().map((sigma) => sweep(sigma, trials.map((t) => pointerRun(hits, p, draws, t, sigma)))),
    head: sigmaGrid().map((sigma) => sweep(sigma, headRuns(pages, p, draws, sigma))),
    memory: kGrid().map((k) => {
      const run = memoryRun(pages, p, k);
      return { param: k, completion: run.completed ? 1 : 0, effortMs: idealMs + run.ms };
    }),
    readerSteps: readerSteps(pages, held),
  };
}

/** Mean time the agents lose to their limits over the error-free time, over every agent and sweep point. */
export function excessMs(e: Evaluation): number {
  const sweeps = [e.pointer, e.head, e.memory];
  return mean(sweeps.map((points) => mean(points.map((pt) => Math.max(0, pt.effortMs - e.idealMs)))));
}
