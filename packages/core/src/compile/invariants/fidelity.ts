// I4 Fidelity (technical-doc §5.5): text is a copy key and nothing else; every key exists; the
// tokens a node's `params` fill are exactly the tokens its copy has. The token-multiset check for
// reworded copy lives in text/fidelity.ts; `checkWording` wraps it as an invariant result.
import type { CopyKey, Glossary, ScreenNode, ScreenPlan } from '../../types';
import { checkFidelity } from '../../text/fidelity';
import { distinctTokenIds } from '../../text/placeholders';
import { fillKeys, isBindingPath, itemSlots, lineSlots, nodeSlots } from '../plan-walk';
import type { CopyMap } from '../plan-walk';
import { resultOf, violation } from '../violation';
import type { InvariantResult } from '../violation';

const KEY = /^[a-z][a-zA-Z0-9_.]+$/;

function nodeFaults(node: ScreenNode, i: number, copy: CopyMap): string[] {
  const at = `node ${i}`;
  const out: string[] = [];
  // A strict slot is a copy key; a loose slot is a copy key or a data binding. Never a sentence.
  for (const s of [nodeSlots(node), lineSlots(node), itemSlots(node)]) {
    const slots = [...s.strict.map((t) => ({ t, loose: false })), ...s.loose.map((t) => ({ t, loose: true }))];
    for (const { t, loose } of slots) {
      if (loose && isBindingPath(t)) continue;
      if (!KEY.test(t)) out.push(`${at}: text is not a copy key`);
      else if (!copy.has(t as CopyKey)) out.push(`${at}: copy key is not in the table`);
    }
  }
  const want = new Set<string>(fillKeys(node).flatMap((k) => distinctTokenIds(copy.get(k)?.text ?? '')));
  const have = new Set(Object.keys(node.params ?? {}));
  for (const id of want) if (!have.has(id)) out.push(`${at}: token ${id} has no params binding`);
  for (const id of have) if (!want.has(id)) out.push(`${at}: params binds ${id}, which the copy never renders`);
  return out;
}

/** A `moreDetails` term (D-98) is a copy key too: it exists, and it holds no token, because nothing fills one. */
function detailFaults(plan: ScreenPlan, copy: CopyMap): string[] {
  return plan.moreDetails.flatMap((d, i) => {
    if (typeof d === 'string') return [];
    const at = `moreDetails ${i}`;
    if (!KEY.test(d.term)) return [`${at}: text is not a copy key`];
    const entry = copy.get(d.term);
    if (entry === undefined) return [`${at}: copy key is not in the table`];
    return distinctTokenIds(entry.text).length > 0 ? [`${at}: a term holds a token nothing fills`] : [];
  });
}

export function checkTextRefs(plan: ScreenPlan, copy: CopyMap): InvariantResult {
  const errors = [...plan.nodes.flatMap((n, i) => nodeFaults(n, i, copy)), ...detailFaults(plan, copy)];
  return resultOf(errors.map((detail) => violation('I4', detail)));
}

/** A reworded string against its source copy: same tokens, nothing protected appears raw. */
export function checkWording(source: string, output: string, glossary: Glossary): InvariantResult {
  const r = checkFidelity(source, output, glossary);
  return resultOf(r.faults.map((f) => violation('I4', `reworded copy: ${f}`)));
}
