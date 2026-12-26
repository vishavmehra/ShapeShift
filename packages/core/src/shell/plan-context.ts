// What `checkPlan` needs to judge one step's plans, built from the FlowGraph, the site's action
// contracts and the loaded copy table (technical-doc §5.5). Pure. Nothing here writes text.
import type { PlanContext } from '../compile/check-plan';
import { D34_ROUTE } from '../compile/invariants/commitment';
import type { FieldTarget } from '../compile/invariants/typed-bindings';
import { FLOW_INTENTS } from '../flow/step-spec';
import type { ActionContract, ActionName, CopyTable, FlowGraph, FlowStep, JsonValue } from '../types';

export interface PlanBasis {
  readonly graph: FlowGraph;
  readonly contracts: readonly ActionContract[];
  readonly copy: CopyTable;
  /** Element names of the loaded catalog (`catalogAllowlist`). */
  readonly catalog: ReadonlySet<string>;
}

const props = (c: ActionContract): Readonly<Record<string, JsonValue>> => {
  const p = c.inputSchema['properties'];
  return typeof p === 'object' && p !== null && !Array.isArray(p) ? (p as Record<string, JsonValue>) : {};
};

/**
 * Field name to the action argument it fills. A personal field fills the `sly_data` key an action
 * reads; its type is text, which the contract does not declare, so the checking copy of that
 * contract gets the key as a string property (the contract the runtime sees is not touched).
 */
function targets(b: PlanBasis): { map: Map<string, FieldTarget>; actions: Map<ActionName, ActionContract> } {
  const actions = new Map<ActionName, ActionContract>();
  const map = new Map<string, FieldTarget>();
  for (const c of b.contracts) {
    const sly = Object.fromEntries((c.slyData?.reads ?? []).map((k) => [k, { type: 'string' } as JsonValue]));
    actions.set(c.name, { ...c, inputSchema: { ...c.inputSchema, properties: { ...props(c), ...sly } } });
    for (const k of c.slyData?.reads ?? []) map.set(k, { action: c.name, arg: k });
  }
  for (const s of b.graph.steps) {
    if (s.kind === 'collect') for (const f of s.fields) if ('arg' in f) map.set(f.name, { action: f.action, arg: f.arg });
    // A chosen option fills the argument of the same name on the first action that takes one.
    if (s.kind === 'choose') {
      const c = b.contracts.find((x) => s.field in props(x));
      if (c) map.set(s.field, { action: c.name, arg: s.field });
    }
  }
  return { map, actions };
}

/** Fields whose action argument is a number: a stepper gives text, the action wants a number. */
export function numericFields(b: PlanBasis): ReadonlySet<string> {
  const t = targets(b);
  const out = new Set<string>();
  for (const [field, target] of t.map) {
    const prop = props(t.actions.get(target.action) ?? ({ inputSchema: {} } as ActionContract))[target.arg];
    const type = typeof prop === 'object' && prop !== null && !Array.isArray(prop) ? (prop as Record<string, JsonValue>)['type'] : undefined;
    if (type === 'integer' || type === 'number') out.add(field);
  }
  return out;
}

/** The collect fields whose value lives in the vault: the only fields a `$vault.<field>` review line may show (I2, D-111). */
export const vaultFieldsOf = (graph: FlowGraph): ReadonlySet<string> =>
  new Set(graph.steps.flatMap((s) => (s.kind === 'collect' ? s.fields.flatMap((f) => ('vault' in f ? [f.name] : [])) : [])));

/**
 * `leadsInto` is for a page that stands in for the steps between it and a write (the lean room page, D-156): the
 * page then belongs to the step that owns the write's button, as the info screen before the hold does (I3 is
 * unchanged: it still asks that the screen belong to the step that leads into the write).
 */
export function planContextFor(
  step: FlowStep,
  originalFields: readonly string[],
  b: PlanBasis,
  pages: PlanContext['pages'],
  review?: PlanContext['review'],
  leadsInto?: FlowStep,
): PlanContext {
  const t = targets(b);
  const next = leadsInto ?? ('next' in step ? b.graph.steps.find((s) => s.id === step.next) : undefined);
  return {
    catalog: b.catalog,
    bindings: { actions: t.actions, intents: FLOW_INTENTS, targets: t.map, vaultFields: vaultFieldsOf(b.graph) },
    commitment: {
      step,
      ...(next ? { next } : {}),
      routeOf: D34_ROUTE,
      ...(step.kind === 'write' && step.extend ? { alsoOwned: new Set([step.extend]) } : {}),
    },
    copy: b.copy.entries,
    ...(pages ? { pages } : {}),
    originalFields,
    ...(review ? { review } : {}),
  };
}
