// Is there an undo to show? (A-081, flow.md S-11.) The answer is the flow's own: an undo is offered exactly
// while the reducer would accept a request for it (the write stands, nothing is unknown, the booking has not
// started), so the button can never promise what the flow would refuse. PURE.
import { canRequest } from '../flow/guards';
import type { FlowState } from '../flow/state';
import type { ActionName, FlowGraph } from '../types';

/** The undo action to offer now (for example `release_hold`), or null. At most one: the flow never holds two (D-91). */
export function undoOffer(graph: FlowGraph, state: FlowState): ActionName | null {
  for (const s of graph.steps) if (s.kind === 'write' && s.undo !== undefined && canRequest(graph, state, s.undo)) return s.undo;
  return null;
}
