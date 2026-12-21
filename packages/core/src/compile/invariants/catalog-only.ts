// I1 Catalog only (technical-doc §5.5): every node is an element of the loaded catalog version.
// PURE. Error detail gives the node index, never the name: a live plan is untrusted text.
import type { ScreenPlan } from '../../types';
import { resultOf, violation } from '../violation';
import type { InvariantResult } from '../violation';

export function checkCatalogOnly(plan: ScreenPlan, allowed: ReadonlySet<string>): InvariantResult {
  return resultOf(
    plan.nodes.flatMap((node, i) =>
      allowed.has(node.c) ? [] : [violation('I1', `node ${i} is not a catalog element`)],
    ),
  );
}
