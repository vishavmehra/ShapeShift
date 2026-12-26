// I2 Typed bindings (technical-doc §5.5): every control binds to a registered action or a flow
// intent, a field control drives an action argument its component can fill, and every data
// binding resolves in an output schema. PURE.
import type { ActionContract, ActionName, ActionSchema, ScreenNode, ScreenPlan } from '../../types';
import { actionPaths, dataPaths, flowActionName, isVaultPath, lastSegment } from '../plan-walk';
import { propertySchema, resolvePath } from '../schema-path';
import { resultOf, violation } from '../violation';
import type { InvariantResult } from '../violation';

/** The action argument a plan field fills (from the FlowGraph's collect and choose steps). */
export interface FieldTarget {
  readonly action: ActionName;
  readonly arg: string;
}

export interface BindingContext {
  readonly actions: ReadonlyMap<ActionName, ActionContract>;
  /** Generic flow intents a `$flow.<name>` may name besides registered actions, e.g. `choose`. */
  readonly intents: ReadonlySet<string>;
  /** `bind.field` to the action argument it fills. */
  readonly targets: ReadonlyMap<string, FieldTarget>;
  /**
   * Names of the FlowGraph's vault fields (`vault: true`): what `$vault.<field>` may name (D-111).
   * Absent means none, so every vault binding fails: the check closes when it is not told.
   */
  readonly vaultFields?: ReadonlySet<string>;
}

const BUTTONS: ReadonlySet<string> = new Set(['ss-button']);
const CHOICES: ReadonlySet<string> = new Set(['ss-choice-cards', 'ss-choice-list']);
const INPUTS: ReadonlySet<string> = new Set(['ss-date', 'ss-stepper', 'ss-text']);
const isControl = (c: string): boolean => BUTTONS.has(c) || CHOICES.has(c) || INPUTS.has(c);

const isNumeric = (t: unknown): boolean => t === 'integer' || t === 'number';

/** The component-to-schema table: can `c` fill an argument shaped like `arg`? */
export function canFill(c: string, arg: ActionSchema, hasOptions: boolean): boolean {
  const type = arg['type'];
  const scalar = type === 'string' || isNumeric(type) || type === 'boolean';
  // A boolean is its own two options; other scalars need an enum or a list from data.
  if (CHOICES.has(c)) return type === 'boolean' || (scalar && (hasOptions || Array.isArray(arg['enum'])));
  if (Array.isArray(arg['enum'])) return false; // a closed set is chosen, never typed
  if (c === 'ss-date') return type === 'string' && arg['format'] === 'date';
  if (c === 'ss-stepper') return isNumeric(type) && typeof arg['minimum'] === 'number' && typeof arg['maximum'] === 'number';
  if (c === 'ss-text') return (type === 'string' && arg['format'] === undefined) || isNumeric(type);
  return false;
}

export function checkBindings(plan: ScreenPlan, ctx: BindingContext): InvariantResult {
  const errors = plan.nodes.flatMap((node, i) => nodeFaults(node, i, ctx));
  return resultOf(errors.map((detail) => violation('I2', detail)));
}

function nodeFaults(node: ScreenNode, i: number, ctx: BindingContext): string[] {
  const out: string[] = [];
  const at = `node ${i}`;
  const needsAction = BUTTONS.has(node.c) || node.c === 'ss-choice-cards';
  const needsField = INPUTS.has(node.c) || node.c === 'ss-choice-list';
  if (isControl(node.c) && node.bind === undefined) out.push(`${at}: control has no binding`);
  if (node.bind !== undefined) {
    if (needsAction && node.bind.action === undefined) out.push(`${at}: control has no action`);
    if (needsField && node.bind.field === undefined) out.push(`${at}: field control has no field`);
    if (node.bind.field !== undefined) out.push(...fieldFaults(node, node.bind.field, at, ctx));
  }
  for (const path of actionPaths(node)) {
    const name = flowActionName(path);
    if (name === undefined || !(ctx.actions.has(name) || ctx.intents.has(name))) {
      out.push(`${at}: binding names no registered action or flow intent`);
    }
  }
  out.push(...dataFaults(node, at, ctx));
  return out;
}

function fieldFaults(node: ScreenNode, field: string, at: string, ctx: BindingContext): string[] {
  const target = ctx.targets.get(field);
  const input = target === undefined ? undefined : ctx.actions.get(target.action)?.inputSchema;
  const schema = target === undefined || input === undefined ? undefined : propertySchema(input, target.arg);
  if (schema === undefined) return [`${at}: field ${field} fills no action argument`];
  if (!canFill(node.c, schema, node.items_from !== undefined || node.options !== undefined)) {
    return [`${at}: component cannot fill the type of argument for ${field}`];
  }
  // A stepper may be narrower than its argument, never wider.
  const lo = schema['minimum'];
  const hi = schema['maximum'];
  const tooWide =
    (typeof node.min === 'number' && typeof lo === 'number' && node.min < lo) ||
    (typeof node.max === 'number' && typeof hi === 'number' && node.max > hi);
  return tooWide ? [`${at}: stepper range exceeds the argument range for ${field}`] : [];
}

function outputOf(path: string, ctx: BindingContext): ActionSchema | undefined {
  const [action, ...rest] = path.split('.').slice(1);
  const out = action === undefined ? undefined : ctx.actions.get(action)?.outputSchema;
  return out === undefined ? undefined : resolvePath(out, rest);
}

function dataFaults(node: ScreenNode, at: string, ctx: BindingContext): string[] {
  const out: string[] = [];
  const paths = dataPaths(node);
  for (const p of paths) {
    if (p.startsWith('$data.') && outputOf(p, ctx) === undefined) {
      out.push(`${at}: data binding ${lastSegment(p)} does not resolve in an output schema`);
    }
  }
  if (node.c === 'ss-chart') out.push(...chartFaults(node, at, ctx));
  if (node.items_from !== undefined) {
    const list = node.items_from.startsWith('$data.') ? outputOf(node.items_from, ctx) : undefined;
    if (list?.['type'] !== 'array') out.push(`${at}: items_from is not a list`);
  }
  out.push(...vaultFaults(node, paths, at, ctx));
  const usesItem = paths.some((p) => p.startsWith('$item.'));
  if ((usesItem || node.item !== undefined) && node.items_from === undefined) {
    out.push(`${at}: item template or $item binding outside a list`);
  }
  return out;
}

/** `ss-chart` (0.4.0): its data is a `$data` path that resolves to an object holding `labels` and `series` (an unresolved path is reported above). */
function chartFaults(node: ScreenNode, at: string, ctx: BindingContext): string[] {
  if (node.data === undefined || !node.data.startsWith('$data.')) return [`${at}: chart data is not a $data path`];
  const schema = outputOf(node.data, ctx);
  if (schema === undefined) return [];
  const props = schema['properties'];
  const shaped = schema['type'] === 'object' && typeof props === 'object' && props !== null && 'labels' in props && 'series' in props;
  return shaped ? [] : [`${at}: chart data is not an object with labels and series`];
}

/**
 * D-111: `$vault.<field>` is a text review value naming a vault field of the flow, and nothing else
 * (the schema already says so; this holds if a plan got past it). Faults name the field, never a value.
 */
function vaultFaults(node: ScreenNode, paths: readonly string[], at: string, ctx: BindingContext): string[] {
  const lines = node.c === 'ss-review' ? (node.groups ?? []).flatMap((g) => g.lines) : [];
  const vaultLines = lines.filter((l) => isVaultPath(l.value));
  const out: string[] = [];
  if (paths.filter(isVaultPath).length > vaultLines.length) out.push(`${at}: vault binding outside a review value`);
  if (vaultLines.some((l) => l.kind === 'price' || l.kind === 'total')) out.push(`${at}: a vault value is not a price`);
  for (const l of vaultLines) {
    const field = lastSegment(l.value);
    if (ctx.vaultFields?.has(field) !== true) out.push(`${at}: vault binding ${field} is not a vault field of the flow`);
  }
  return out;
}
