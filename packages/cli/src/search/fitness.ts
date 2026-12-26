// Fitness of a layout for one visitor: minus the model cost (Fitts' time to reach each target, Hick-Hyman
// time to choose, and the per-screen overhead) summed over the pages, from core's own `screenCost`, minus the
// time the regression agents lose to their limits (agents/evaluate.ts: a noisy pointer, a head pointer's
// dwell and jitter, a small memory), weighted by AGENTS.fitnessWeight. The cost counts the h1 row and a live
// hold's two rows that the solver leaves out of its cuts (solver.ts: "ponytail: two rows"). Higher is better.
// The agents are modelled limits, not people: the fitness steers the search and nothing more (R2: no model).
import type { ChunkParams, FieldMetric } from '../../../core/src/layout/chunk';
import { evaluate, excessMs, idealMsOf, pagesOf } from '../agents/evaluate';
import type { Draws } from '../agents/draws';
import { AGENTS } from './config';
import type { Genome } from './genome';

export function fitnessOf(metrics: readonly FieldMetric[], g: Genome, params: ChunkParams, held: boolean, draws: Draws): number {
  const pages = pagesOf(metrics, g.sizes);
  return -(idealMsOf(pages, params, held) + AGENTS.fitnessWeight * excessMs(evaluate(pages, params, draws, held)));
}
