// One niche against its baselines (audit.md N9, the two-baseline benchmark). The shaped layout (the search's
// elite) and the solver's own layout are scored with the visitor's target size and pitch. The two baselines are
// the original screen as one page with no chunking: at a typical target size and at the WCAG 2.5.8 minimum
// (AGENTS.baselines). All four meet the same draws. The baselines use the elite's own field metrics (the same
// component), so the comparison is about the layout and the target size, not the control.
import type { ChunkParams, FieldMetric } from '../../../core/src/layout/chunk';
import { AGENTS } from '../search/config';
import type { Draws } from './draws';
import { evaluate, pagesOf } from './evaluate';
import type { Evaluation } from './evaluate';

export interface Compared {
  readonly step: string;
  readonly viewport: string;
  readonly group: string;
  readonly bBin: number;
  readonly shaped: Evaluation;
  readonly solver: Evaluation;
  /** Only while `AGENTS.baselines.typicalSourced` (NEW-8): the typical page's size is a placeholder, so it is not scored. */
  readonly typical?: Evaluation;
  readonly aa: Evaluation;
}

export interface NicheInput {
  readonly step: string;
  readonly viewport: string;
  readonly group: string;
  readonly bBin: number;
  readonly metrics: readonly FieldMetric[];
  readonly shaped: readonly number[];
  readonly solver: readonly number[];
  readonly params: ChunkParams;
  readonly draws: Draws;
}

export function compare(n: NicheInput): Compared {
  const one = (widthPx: number): Evaluation => evaluate([n.metrics], { ...n.params, widthPx, limit: null }, n.draws, false);
  return {
    step: n.step,
    viewport: n.viewport,
    group: n.group,
    bBin: n.bBin,
    shaped: evaluate(pagesOf(n.metrics, n.shaped), n.params, n.draws, false),
    solver: evaluate(pagesOf(n.metrics, n.solver), n.params, n.draws, false),
    ...(AGENTS.baselines.typicalSourced ? { typical: one(AGENTS.baselines.typicalTargetPx) } : {}),
    aa: one(AGENTS.baselines.aaTargetPx),
  };
}
