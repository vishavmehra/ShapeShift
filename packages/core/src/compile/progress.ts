// "Step n of m" (A-042, design-doc §6.3): where a step sits among the screens of its flow. PURE, from the
// FlowGraph alone. A step with no screen (a read, a write, an irreversible action) is not counted, and the
// result is not a step to get through, so it has no number: the plan shows no progress there.
import type { FlowGraph, FlowStep, StepId } from '../types';

const HAS_SCREEN: ReadonlySet<FlowStep['kind']> = new Set(['collect', 'choose', 'info', 'review']);

export interface Progress {
  /** 1-based position among the counted screens. */
  readonly n: number;
  /** How many screens the flow has before its result. */
  readonly m: number;
}

/** The step's place along the chain of `next`, from the first step; null when it has no number. */
export function stepProgress(graph: FlowGraph, step: StepId): Progress | null {
  const byId = new Map<StepId, FlowStep>(graph.steps.map((s) => [s.id, s]));
  const screens: StepId[] = [];
  const seen = new Set<StepId>();
  for (let at = graph.steps[0]; at !== undefined && !seen.has(at.id); at = 'next' in at ? byId.get(at.next) : undefined) {
    seen.add(at.id); // a graph that loops back is cut here instead of running for ever
    if (HAS_SCREEN.has(at.kind)) screens.push(at.id);
  }
  const i = screens.indexOf(step);
  return i < 0 ? null : { n: i + 1, m: screens.length };
}
