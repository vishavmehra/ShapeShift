// Collect steps that sit next to each other (D-156). PURE. A run is a collect step and the collect steps that
// follow it directly, each the previous one's `next`, as long as their fields feed the same place: the same
// read action, or the vault. Nothing runs between the steps of a run, so lean (no chunk limit) may ask them
// on one screen. A choice, a read, a write or a review ends a run; so does a step of mixed fields. Whether a
// run IS merged is not decided here: layout/merge.ts decides what fits and run-screen.ts what it is called.
import type { CollectStep, FlowGraph, FlowStep, StepId } from '../types';

/** Where a collect step's answers go: 'vault', the one action they all fill, or null (a mix, which never runs on). */
function feeds(s: CollectStep): string | null {
  const places = new Set(s.fields.map((f) => ('vault' in f ? 'vault' : `action:${f.action}`)));
  return s.fields.length > 0 && places.size === 1 ? ([...places][0] ?? null) : null;
}

const isCollect = (s: FlowStep | undefined): s is CollectStep => s?.kind === 'collect';

/** `id`'s collect step and those that follow it in a run, in order; empty if `id` is not a collect step. */
export function runFrom(graph: FlowGraph, id: StepId): readonly CollectStep[] {
  const byId = new Map(graph.steps.map((s) => [s.id, s] as const));
  const first = byId.get(id);
  if (!isCollect(first)) return [];
  const place = feeds(first);
  const run: CollectStep[] = [first];
  for (let next = byId.get(first.next); isCollect(next) && place !== null && feeds(next) === place && !run.includes(next); next = byId.get(next.next)) {
    run.push(next);
  }
  return run;
}
