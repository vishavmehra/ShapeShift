// Shared fixtures: the real hotel flow and contracts, plus a fake DataStore-less runner.
import { contracts } from '../../../../sites/hotel/backend/contracts.js';
import flows from '../../../../sites/hotel/shapeshift-flows.json';
import { loadFlowGraph } from '../../src/flow/load';
import type { ActionContract, FlowGraph } from '../../src/types';

export const hotelJson: unknown = flows;

export const hotelActions: readonly ActionContract[] = Object.entries(contracts).map(([name, c]) => ({
  name,
  description: name,
  effect: c.effect,
  inputSchema: c.inputSchema,
  ...(c.outputSchema ? { outputSchema: c.outputSchema } : {}),
  ...(c.slyReads ? { slyData: { reads: c.slyReads as never, writes: [] } } : {}),
}));

export function hotelGraph(): FlowGraph {
  const r = loadFlowGraph(hotelJson);
  if (!r.ok) throw new Error(`hotel flow invalid: ${r.errors.map((e) => e.detail).join('; ')}`);
  return r.graph;
}
