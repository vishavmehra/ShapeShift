// FlowStep to layout StepSpec adapter (architecture §4.2: flow may feed layout). PURE.
// A FlowStep names its fields but not their types; those live in the site's action schemas. This
// reads the types from the schemas and the copy keys from the step and a small caller-supplied map,
// so it never writes text: a key it cannot find is an error, not a guess (I4).
// The reference viewport (D-50) is not here: it belongs to the solver's SolveInput, so the caller passes it.
import type { ChoiceSpec, FieldSpec, StepSpec } from '../layout/spec';
import type {
  ActionContract,
  ActionName,
  BindingPath,
  CollectField,
  CopyKey,
  FlowGraph,
  FlowStep,
  PlanParams,
  SsError,
  StepId,
} from '../types';

/** Engine-level copy keys every form screen shares. They must exist in a copy table (see `hasCopy`). */
export const SPEC_KEYS = {
  continue: 'action.continue.label' as CopyKey,
  next: 'action.next.label' as CopyKey,
  choose: 'action.choose.label' as CopyKey,
} as const;

/** Flow bindings the buttons and the choice drive (invariant I2 checks them against the FlowGraph). */
const FLOW = { continue: '$flow.continue', next: '$flow.next', choose: '$flow.choose' } as const satisfies Record<string, BindingPath>;

/** Card and list copy a schema cannot give: the lines under a title, the button, "more", the option count. */
export interface ChoiceCopy {
  readonly lines?: readonly CopyKey[];
  readonly button?: CopyKey;
  readonly more?: CopyKey;
  /** The most options. Default: the array's `maxItems` in the output schema. */
  readonly n?: number;
}

/** Copy keys the conventions cannot derive. Every key is checked against `hasCopy`. */
export interface SpecCopy {
  /** Field name to label (legend for a choice). Default: the step's `title_key` when the step has one field. */
  readonly labels?: Readonly<Record<string, CopyKey>>;
  readonly hints?: Readonly<Record<string, CopyKey>>;
  /** Step id to the label of its submit button. Default: `SPEC_KEYS.continue`. */
  readonly submit?: Readonly<Record<StepId, CopyKey>>;
  readonly titleParams?: Readonly<Record<StepId, PlanParams>>;
  /** Choice field name to its card and list copy. */
  readonly choices?: Readonly<Record<string, ChoiceCopy>>;
}

export interface StepSpecContext {
  readonly graph: FlowGraph;
  readonly actions: readonly ActionContract[];
  readonly copy?: SpecCopy;
  /** Is this key in the copy tables? Omitted: every key is trusted. */
  readonly hasCopy?: (key: CopyKey) => boolean;
}

export type StepSpecResult =
  | {
      readonly ok: true;
      readonly spec: StepSpec;
      /** Names of the fields that hold personal values (`vault: true` in the FlowGraph). FieldSpec has no such flag. */
      readonly vault: readonly string[];
    }
  | { readonly ok: false; readonly errors: readonly SsError[] };

type Schema = Readonly<Record<string, unknown>>;
const isSchema = (v: unknown): v is Schema => typeof v === 'object' && v !== null && !Array.isArray(v);
const sub = (s: Schema | undefined, name: string): Schema | undefined => {
  const props = s?.['properties'];
  const v = isSchema(props) && Object.hasOwn(props, name) ? props[name] : undefined;
  return isSchema(v) ? v : undefined;
};
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

/** Properties are left out when undefined (exactOptionalPropertyTypes). */
const opt = <K extends string, V>(k: K, v: V | undefined): { [P in K]?: V } => (v === undefined ? {} : ({ [k]: v } as { [P in K]?: V }));

class Collector {
  readonly errors: SsError[] = [];
  readonly keys: CopyKey[] = [];
  bad(detail: string): void {
    this.errors.push({ code: 'VALIDATION', detail, at: 'flow.step-spec' });
  }
  /** Record a key the spec will emit. */
  key<T extends CopyKey | undefined>(k: T): T {
    if (k !== undefined) this.keys.push(k);
    return k;
  }
}

function argField(f: Extract<CollectField, { action: ActionName }>, label: CopyKey | undefined, hint: CopyKey | undefined, ctx: StepSpecContext, c: Collector): FieldSpec | undefined {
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
    ...(kind === 'number' ? { ...opt('min', num(schema['minimum'])), ...opt('max', num(schema['maximum'])) } : {}),
  };
}

function vaultField(f: Extract<CollectField, { vault: true }>, label: CopyKey | undefined, hint: CopyKey | undefined, c: Collector): FieldSpec | undefined {
  if (!label) return void c.bad(`no label for field ${f.name}`);
  const inputType = f.autocomplete === 'email' ? 'email' : f.autocomplete === 'tel' ? 'tel' : 'text';
  return { name: f.name, kind: 'text', label, ...opt('hint', hint), required: true, inputType, ...opt('autocomplete', f.autocomplete) };
}

function choiceField(step: Extract<FlowStep, { kind: 'choose' }>, label: CopyKey | undefined, hint: CopyKey | undefined, ctx: StepSpecContext, c: Collector): FieldSpec | undefined {
  const [root = '', ...path] = step.options_from.split('.');
  const action = ctx.actions.find((a) => a.name === root);
  if (!action) return void c.bad(`${step.id}: unknown action ${root}`);
  let list: Schema | undefined = isSchema(action.outputSchema) ? action.outputSchema : undefined;
  for (const p of path) list = sub(list, p);
  const item = isSchema(list?.['items']) ? list['items'] : undefined;
  if (list?.['type'] !== 'array' || !item) return void c.bad(`${step.id}: ${step.options_from} is not a list in ${root}'s output`);
  if (!sub(item, 'id') || !sub(item, 'name')) return void c.bad(`${step.id}: ${step.options_from} items need id and name`);
  const cc = ctx.copy?.choices?.[step.field];
  const n = cc?.n ?? num(list['maxItems']);
  if (n === undefined) return void c.bad(`${step.id}: choice ${step.field} needs n (copy.choices or maxItems)`);
  if (!label) return void c.bad(`no label for field ${step.field}`);
  const choice: ChoiceSpec = {
    itemsFrom: `$data.${step.options_from}`,
    card: { title: '$item.name', lines: (cc?.lines ?? []).map((k) => c.key(k)), button: c.key(cc?.button ?? SPEC_KEYS.choose) },
    row: { value: '$item.id', label: '$item.name' },
    n,
    ...opt('more', c.key(cc?.more)),
  };
  return { name: step.field, kind: 'choice', label, ...opt('hint', hint), required: true, action: FLOW.choose, choice };
}

/** The spec for one `collect` or `choose` step. Other kinds have their own screens, not form fields. */
export function buildStepSpec(stepId: StepId, ctx: StepSpecContext): StepSpecResult {
  const c = new Collector();
  const step = ctx.graph.steps.find((s) => s.id === stepId);
  if (!step) c.bad(`unknown step ${stepId}`);
  else if (step.kind !== 'collect' && step.kind !== 'choose') c.bad(`${stepId} (${step.kind}) has no form screen`);
  if (!step || (step.kind !== 'collect' && step.kind !== 'choose')) return { ok: false, errors: c.errors };

  const title = c.key(step.title_key);
  if (!title) c.bad(`${stepId} has no title_key`);
  const names = step.kind === 'collect' ? step.fields.map((f) => f.name) : [step.field];
  const labelOf = (name: string): CopyKey | undefined => c.key(ctx.copy?.labels?.[name] ?? (names.length === 1 ? title : undefined));
  const hintOf = (name: string): CopyKey | undefined => c.key(ctx.copy?.hints?.[name]);

  const fields: FieldSpec[] = [];
  const vault: string[] = [];
  if (step.kind === 'collect') {
    for (const f of step.fields) {
      const made = 'vault' in f ? vaultField(f, labelOf(f.name), hintOf(f.name), c) : argField(f, labelOf(f.name), hintOf(f.name), ctx, c);
      if ('vault' in f) vault.push(f.name);
      if (made) fields.push(made);
    }
  } else {
    const made = choiceField(step, labelOf(step.field), hintOf(step.field), ctx, c);
    if (made) fields.push(made);
  }

  const submit = { label: c.key(ctx.copy?.submit?.[stepId] ?? SPEC_KEYS.continue), action: FLOW.continue };
  const advance = { label: c.key(SPEC_KEYS.next), action: FLOW.next };
  if (ctx.hasCopy) for (const k of new Set(c.keys)) if (!ctx.hasCopy(k)) c.bad(`${k} is not in the copy table`);
  if (c.errors.length > 0 || !title) return { ok: false, errors: c.errors };

  const titleParams = ctx.copy?.titleParams?.[stepId];
  return { ok: true, spec: { step: stepId, title, ...opt('titleParams', titleParams), fields, submit, advance }, vault };
}
