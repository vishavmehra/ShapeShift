// The fields the ORIGINAL step presents, for invariant I6 (information parity): "every field of the
// original step is shown or listed under More details". The compiler asks here instead of trusting a
// plan to say what it left out. PURE.
//
// collect: each field it asks for, vault fields included. choose: the control and every fact about an
// option except its identifier. info: every field of the output it shows (nested objects by leaf name,
// as I6 compares; an array is one field). result: the same for the irreversible action that leads to
// it. review: the site's `reviewDetails` (I8 judges the prices), so the caller passes them.
// read, write and irreversible have no screen of their own.
import type { ActionContract, FlowGraph, SsError, StepId } from '../types';
import { isSchema, sub } from './schema-util';
import type { Schema } from './schema-util';
import { ID_FIELD } from './spec-copy';

export interface OriginalFieldsContext {
  readonly graph: FlowGraph;
  readonly actions: readonly ActionContract[];
  /** The site's `reviewDetails` keys for the irreversible action, with `aliases` where a key differs from its data field. */
  readonly review?: { readonly reviewDetails: readonly string[]; readonly aliases?: Readonly<Record<string, string>> };
}

export type OriginalFieldsResult =
  | { readonly ok: true; readonly fields: readonly string[] }
  | { readonly ok: false; readonly errors: readonly SsError[] };

const bad = (detail: string): OriginalFieldsResult => ({ ok: false, errors: [{ code: 'VALIDATION', detail, at: 'flow.original-fields' }] });

/** Leaf property names of an object schema, in declaration order, without the identifier. */
function leaves(schema: Schema | undefined): string[] {
  const props = schema?.['properties'];
  if (!isSchema(props)) return [];
  return Object.keys(props).flatMap((name) => {
    const p = sub(schema, name);
    return p?.['type'] === 'object' && isSchema(p['properties']) ? leaves(p) : name === ID_FIELD ? [] : [name];
  });
}

const outputOf = (a: ActionContract | undefined): Schema | undefined => (isSchema(a?.outputSchema) ? a.outputSchema : undefined);

export function originalFields(stepId: StepId, ctx: OriginalFieldsContext): OriginalFieldsResult {
  const step = ctx.graph.steps.find((s) => s.id === stepId);
  if (!step) return bad(`unknown step ${stepId}`);
  const action = (name: string): ActionContract | undefined => ctx.actions.find((a) => a.name === name);
  switch (step.kind) {
    case 'collect':
      return { ok: true, fields: step.fields.map((f) => f.name) };
    case 'choose': {
      const [root = '', ...path] = step.options_from.split('.');
      const found = action(root);
      if (!found) return bad(`${step.id}: unknown action ${root}`);
      let list = outputOf(found);
      for (const p of path) list = sub(list, p);
      const item = list?.['type'] === 'array' && isSchema(list['items']) ? list['items'] : undefined;
      return item ? { ok: true, fields: [step.field, ...leaves(item)] } : bad(`${step.id}: ${step.options_from} is not a list in ${root}'s output`);
    }
    case 'info': {
      const found = action(step.data_from);
      return found ? { ok: true, fields: leaves(outputOf(found)) } : bad(`${step.id}: unknown action ${step.data_from}`);
    }
    case 'result': {
      const names = ctx.graph.steps.flatMap((s) => (s.kind === 'irreversible' && s.next === step.id ? [s.action] : []));
      const missing = names.find((n) => !action(n));
      if (missing) return bad(`${step.id}: unknown action ${missing}`);
      return { ok: true, fields: [...new Set(names.flatMap((n) => leaves(outputOf(action(n)))))] };
    }
    case 'review': {
      const r = ctx.review;
      return r ? { ok: true, fields: r.reviewDetails.map((k) => r.aliases?.[k] ?? k) } : bad(`${step.id}: a review needs the site's reviewDetails`);
    }
    case 'read':
    case 'write':
    case 'irreversible':
      return { ok: true, fields: [] };
  }
}
