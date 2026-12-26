// collect and choose steps to a form StepSpec (fields, choice cards). PURE; see spec-copy.ts.
import type { ChoiceSpec, FieldSpec } from '../layout/spec';
import type { ActionName, BindingPath, CollectField, CopyKey, FlowStep, RowTemplate } from '../types';
import { isSchema, num, sub } from './schema-util';
import type { Schema } from './schema-util';
import { Collector, ID_FIELD, SPEC_KEYS, flow, opt } from './spec-copy';
import type { ChoiceCopy, StepSpecContext } from './spec-copy';

type Labels = { readonly label: CopyKey | undefined; readonly hint: CopyKey | undefined };

/**
 * A date's window. The ss-date year list runs from `min` to `max`, and a plan holds bindings, not dates, so the
 * contract names the output leaf that bounds the argument: `x-ss-min` and `x-ss-max`, each `action.leaf`, for example
 * `get_policies.bookableFrom`. Both must be a `format: date` leaf of a known action's output, else the build fails.
 */
function dateBound(name: string, schema: Schema, key: 'x-ss-min' | 'x-ss-max', ctx: StepSpecContext, c: Collector): BindingPath | undefined {
  const ref = schema[key];
  if (ref === undefined) return undefined;
  const [action, ...path] = typeof ref === 'string' && /^\w+(\.\w+)+$/.test(ref) ? ref.split('.') : [];
  const out = ctx.actions.find((a) => a.name === action)?.outputSchema;
  let leaf: Schema | undefined = isSchema(out) ? out : undefined;
  for (const p of path) leaf = sub(leaf, p);
  if (leaf?.['format'] !== 'date') return void c.bad(`${name}: ${key} must name a date leaf of an action's output (action.leaf)`);
  return `$data.${action}.${path.join('.')}` as BindingPath;
}

function argField(f: Extract<CollectField, { action: ActionName }>, { label, hint }: Labels, ctx: StepSpecContext, c: Collector): FieldSpec | undefined {
  const action = ctx.actions.find((a) => a.name === f.action);
  if (!action) return void c.bad(`${f.name}: unknown action ${f.action}`);
  const schema = sub(action.inputSchema, f.arg);
  if (!schema) return void c.bad(`${f.name}: ${f.action} has no input ${f.arg}`);
  const type = schema['type'];
  const kind =
    schema['enum'] !== undefined ? undefined : type === 'string' && schema['format'] === 'date' ? 'date' : type === 'string' ? 'text' : type === 'integer' || type === 'number' ? 'number' : undefined;
  if (!kind) return void c.bad(`${f.name}: unsupported type for ${f.action}.${f.arg}`);
  if (!label) return void c.bad(`no label for field ${f.name}`);
  const required = Array.isArray(action.inputSchema['required']) && action.inputSchema['required'].includes(f.arg);
  return {
    name: f.name,
    kind,
    label,
    ...opt('hint', hint),
    ...(required ? { required: true } : {}),
    ...(kind === 'text' ? { inputType: 'text' as const } : {}),
    ...(kind === 'date' ? { ...opt('min', dateBound(f.name, schema, 'x-ss-min', ctx, c)), ...opt('max', dateBound(f.name, schema, 'x-ss-max', ctx, c)) } : {}),
    ...(kind === 'number' ? { ...opt('min', num(schema['minimum'])), ...opt('max', num(schema['maximum'])) } : {}),
  };
}

/** A personal field: a text input whose answer lives in the vault. `vault: true` is its classification. */
function vaultField(f: Extract<CollectField, { vault: true }>, { label, hint }: Labels, c: Collector): FieldSpec | undefined {
  if (!label) return void c.bad(`no label for field ${f.name}`);
  const inputType = f.autocomplete === 'email' ? 'email' : f.autocomplete === 'tel' ? 'tel' : 'text';
  return { name: f.name, kind: 'text', label, ...opt('hint', hint), required: true, vault: true, inputType, ...opt('autocomplete', f.autocomplete) };
}

/** The disclosure of a list row: its summary key, and each line a `$item` path as written or a copy key (checked against the tables with the rest). */
function rowDetails(d: NonNullable<ChoiceCopy['details']> | undefined, c: Collector): Pick<RowTemplate, 'details'> {
  if (d === undefined) return {};
  const lines = d.lines.map((l) => (l.startsWith('$') ? (l as BindingPath) : c.key(l as CopyKey)));
  return { details: { text: c.key(d.text), lines } };
}

function choiceField(step: Extract<FlowStep, { kind: 'choose' }>, { label, hint }: Labels, ctx: StepSpecContext, c: Collector): FieldSpec | undefined {
  const [root = '', ...path] = step.options_from.split('.');
  const action = ctx.actions.find((a) => a.name === root);
  if (!action) return void c.bad(`${step.id}: unknown action ${root}`);
  let list: Schema | undefined = isSchema(action.outputSchema) ? action.outputSchema : undefined;
  for (const p of path) list = sub(list, p);
  const item = isSchema(list?.['items']) ? list['items'] : undefined;
  if (list?.['type'] !== 'array' || !item) return void c.bad(`${step.id}: ${step.options_from} is not a list in ${root}'s output`);
  if (!sub(item, ID_FIELD) || !sub(item, 'name')) return void c.bad(`${step.id}: ${step.options_from} items need ${ID_FIELD} and name`);
  const cc = ctx.copy?.choices?.[step.field];
  const n = cc?.n ?? num(list['maxItems']);
  if (n === undefined) return void c.bad(`${step.id}: choice ${step.field} needs n (copy.choices or maxItems)`);
  if (!label) return void c.bad(`no label for field ${step.field}`);
  const choice: ChoiceSpec = {
    itemsFrom: `$data.${step.options_from}`,
    card: { title: '$item.name', lines: (cc?.lines ?? []).map((k) => c.key(k)), button: c.key(cc?.button ?? SPEC_KEYS.choose) },
    row: { value: `$item.${ID_FIELD}`, label: c.key(cc?.row) ?? '$item.name', ...rowDetails(cc?.details, c) },
    n,
    ...opt('more', c.key(cc?.more)),
  };
  return { name: step.field, kind: 'choice', label, ...opt('hint', hint), required: true, action: flow('choose'), choice };
}

/** The fields of a collect or choose step. `title` is the default label of a single-field step. */
export function buildFields(step: Extract<FlowStep, { kind: 'collect' | 'choose' }>, title: CopyKey | undefined, ctx: StepSpecContext, c: Collector): FieldSpec[] {
  const names = step.kind === 'collect' ? step.fields.map((f) => f.name) : [step.field];
  const labels = (name: string): Labels => ({
    label: c.key(ctx.copy?.labels?.[name] ?? (names.length === 1 ? title : undefined)),
    hint: c.key(ctx.copy?.hints?.[name]),
  });
  const out: (FieldSpec | undefined)[] =
    step.kind === 'collect'
      ? step.fields.map((f) => ('vault' in f ? vaultField(f, labels(f.name), c) : argField(f, labels(f.name), ctx, c)))
      : [choiceField(step, labels(step.field), ctx, c)];
  return out.filter((f): f is FieldSpec => f !== undefined);
}
