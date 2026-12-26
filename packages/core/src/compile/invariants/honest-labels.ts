// I7 Honest labels (technical-doc §5.5): a label key's `boundTo` must equal the action its
// control is bound to, so a "Back" can never book. Both directions: a control's label belongs to
// the control's own action, and a label that belongs to an action is never used as anything
// but that action's control label. PURE.
import type { ScreenNode, ScreenPlan } from '../../types';
import { allKeys, controls } from '../plan-walk';
import type { CopyMap } from '../plan-walk';
import { resultOf, violation } from '../violation';
import type { InvariantResult } from '../violation';

function nodeFaults(node: ScreenNode, i: number, copy: CopyMap): string[] {
  const at = `node ${i}`;
  const ctl = controls(node);
  const out: string[] = [];
  for (const c of ctl) {
    if (copy.get(c.key)?.boundTo !== c.action) out.push(`${at}: label belongs to a different action than its control`);
  }
  const labels = new Set(ctl.map((c) => c.key));
  for (const key of allKeys(node)) {
    if (!labels.has(key) && copy.get(key)?.boundTo !== undefined) {
      out.push(`${at}: action label used where it names no control`);
    }
  }
  return out;
}

/** A `moreDetails` term (D-98) names a value; an action label there would make a fact look like a button. */
const detailFaults = (plan: ScreenPlan, copy: CopyMap): string[] =>
  plan.moreDetails.flatMap((d, i) =>
    typeof d !== 'string' && copy.get(d.term)?.boundTo !== undefined ? [`moreDetails ${i}: action label used where it names no control`] : [],
  );

export function checkHonestLabels(plan: ScreenPlan, copy: CopyMap): InvariantResult {
  const errors = [...plan.nodes.flatMap((n, i) => nodeFaults(n, i, copy)), ...detailFaults(plan, copy)];
  return resultOf(errors.map((detail) => violation('I7', detail)));
}
