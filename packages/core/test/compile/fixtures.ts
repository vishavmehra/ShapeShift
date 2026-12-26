// Builders for invariant tests. Plain strings go in, branded types come out, so the tests read
// like the plans in api-contracts §5.
import type {
  ActionContract,
  ActionSchema,
  BindingPath,
  CopyEntry,
  CopyKey,
  Effect,
  ScreenNode,
  ScreenPlan,
} from '../../src/types';
import type { CopyMap } from '../../src/compile/plan-walk';

export const key = (k: string): CopyKey => k as CopyKey;
export const path = (p: string): BindingPath => p as BindingPath;

/** A node as loose JSON: plain strings stand in for branded keys and paths. */
export interface NodeSpec {
  c: string;
  [field: string]: unknown;
}

/** A node from loose strings. */
export const node = (spec: NodeSpec): ScreenNode => spec as unknown as ScreenNode;

export function planOf(nodes: readonly ScreenNode[], over: Partial<ScreenPlan> = {}): ScreenPlan {
  return {
    v: 2,
    catalog: '0.4.0',
    step: 'choose_room',
    class: 'C3',
    nodes,
    moreDetails: [],
    source: 'shipped',
    ...over,
  };
}

export const contract = (
  name: string,
  effect: Effect,
  inputSchema: ActionSchema = { type: 'object', properties: {} },
  outputSchema?: ActionSchema,
): ActionContract => ({
  name,
  description: name,
  effect,
  inputSchema,
  ...(outputSchema === undefined ? {} : { outputSchema }),
});

export const copyOf = (entries: Record<string, CopyEntry>): CopyMap =>
  new Map(Object.entries(entries).map(([k, v]) => [key(k), v]));

export const actionMap = (...cs: ActionContract[]): ReadonlyMap<string, ActionContract> =>
  new Map(cs.map((c) => [c.name, c]));
