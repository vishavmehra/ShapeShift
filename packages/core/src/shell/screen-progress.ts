// "Step n of m" over the screens this visitor really sees (A-042). stepProgress counts the FlowGraph's steps, which is
// right while a step is a screen; a screen that holds several steps (a merged run, the lean room page) or a write
// that has a screen of its own (one-step) breaks that, so the count here goes by screens. PURE.
import type { Progress } from '../compile/progress';
import type { Derived, FlowGraph, FlowStep, StepId } from '../types';
import type { ScreenSource } from './surface';

/** Which steps are the first (or only) step of a screen, and where each step's screen starts. */
export interface ScreenCount {
  readonly counted: (id: StepId) => boolean;
  readonly startOf: (id: StepId) => StepId;
}

/** The step's place among the screens along the chain of `next`; null when its screen is not counted. */
export function screenProgress(graph: FlowGraph, step: StepId, c: ScreenCount): Progress | null {
  const byId = new Map<StepId, FlowStep>(graph.steps.map((s) => [s.id, s]));
  const screens: StepId[] = [];
  const seen = new Set<StepId>();
  for (let at = graph.steps[0]; at !== undefined && !seen.has(at.id); at = 'next' in at ? byId.get(at.next) : undefined) {
    seen.add(at.id); // a graph that loops back is cut here instead of running for ever
    if (c.counted(at.id)) screens.push(at.id);
  }
  const i = screens.indexOf(c.startOf(step));
  return i < 0 ? null : { n: i + 1, m: screens.length };
}

/** What the screen source says about which steps start a counted screen; none while it says nothing (a test double): the graph's own count then stands. */
export const screenCountOf = (screens: ScreenSource, derived: Derived): ScreenCount | undefined => {
  const { counted, startOf } = screens;
  return counted === undefined ? undefined : { counted: (id) => counted(id, derived), startOf: (id) => startOf?.(id, derived) ?? id };
};
