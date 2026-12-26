// The lean page that chooses a room, holds it and asks the guest's details WITHOUT leaving (D-156, design-doc §28:
// "Screen 2: list of rooms ... hold on choose ... guest details at the bottom"). PURE.
//
// The FlowGraph is not changed. It still reads choose -> info (the room's details) -> write (the hold) -> reads
// (the quote) -> collect (the guest's details). What changes is which of those have a screen of their own for a
// lean visitor:
//   - the choose step shows the list with ONE button, bound to the hold, so choosing a room holds it;
//   - the info step and the reads between have no screen (the details are read on the way, before the hold);
//   - the collect step shows the held room's details above the guest's fields, under the same heading.
// The engine never makes up a heading, so a site opts in by writing one: the choose step's `title_key` plus `.hold`
// (`step.room.title.hold`), the way `.plain` and `.run` variants are written. Without it the flow is unchanged.
import type { CollectStep, ChooseStep, CopyKey, Derived, FlowGraph, FlowStep, InfoStep, StepId, WriteStep } from '../types';

/** Suffix of the copy key that names the page, after the choose step's `title_key`. */
export const STAY_TITLE_SUFFIX = '.hold';

export interface Stay {
  readonly choose: ChooseStep;
  readonly info: InfoStep;
  readonly write: WriteStep;
  /** The steps between the write and the collect step: reads, which have no screen anyway. */
  readonly between: readonly StepId[];
  readonly collect: CollectStep;
  readonly title: CopyKey;
}

/** Lean only: the structure with no chunk limit, which keeps a page whole (technical-doc §5.1). */
export const staysOn = (d: Derived): boolean => d.structural.chunking === 'all' && d.ability.chunkLimit === null;

/** The step graph's one choose, info, write, read*, collect chain, if it has one. */
function chainFrom(graph: FlowGraph, choose: ChooseStep): Omit<Stay, 'title'> | undefined {
  const byId = new Map(graph.steps.map((s) => [s.id, s] as const));
  const info = byId.get(choose.next);
  if (info?.kind !== 'info') return undefined;
  const write = byId.get(info.next);
  if (write?.kind !== 'write') return undefined;
  const between: StepId[] = [];
  let at: FlowStep | undefined = byId.get(write.next);
  while (at?.kind === 'read' && !between.includes(at.id)) {
    between.push(at.id);
    at = byId.get(at.next);
  }
  return at?.kind === 'collect' ? { choose, info, write, between, collect: at } : undefined;
}

/** The chain of the flow, its heading, and nothing at all unless lean and the site wrote the heading. */
export function stayOf(graph: FlowGraph, derived: Derived, hasCopy: ((k: CopyKey) => boolean) | undefined): Stay | undefined {
  if (!staysOn(derived)) return undefined;
  for (const s of graph.steps) {
    if (s.kind !== 'choose' || s.title_key === undefined) continue;
    const title = `${s.title_key}${STAY_TITLE_SUFFIX}` as CopyKey;
    const chain = chainFrom(graph, s);
    if (chain !== undefined && hasCopy?.(title) === true) return { ...chain, title };
  }
  return undefined;
}

/** No screen of their own: the info step and the reads after the hold. The write never has one. */
export const hasNoScreen = (stay: Stay, id: StepId): boolean => id === stay.info.id || stay.between.includes(id);

/** The page that shows `id` starts here: the choose step for the steps it passes through, else none (the step starts its own). */
export const stayStart = (stay: Stay, id: StepId): StepId | undefined =>
  id === stay.info.id || id === stay.write.id || stay.between.includes(id) ? stay.choose.id : undefined;
