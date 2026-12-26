// An empty choice's screen, as a layout spec (T-742, design-doc §18 "Empty"). PURE. When a read comes back with no options
// (no free room), the screen says so in the site's own words and offers the nearest alternatives as one-tap choices, each
// of which answers one earlier question again (the day) and runs the read once more. The shell asks for this screen only
// when the choice's own list is empty (`isEmptyChoice`): code decides from the data, the site writes the words, no model.
// Every copy key comes from the site spec and is checked against the copy tables, so nothing here writes text (I4).
import type { EmptySpec } from '../layout/spec';
import type { BindingPath, FlowStep, JsonValue, SsError, StepId } from '../types';
import { isSchema, num, sub } from './schema-util';
import type { Schema } from './schema-util';
import { Collector, flow } from './spec-copy';
import type { StepSpecContext } from './spec-copy';
import { secondaryOf } from './step-spec';

/** Does this choose step have a screen of its own for an empty list? Only when the site wrote one. */
export const hasEmptyScreen = (step: FlowStep, ctx: Pick<StepSpecContext, 'copy'>): boolean =>
  step.kind === 'choose' && ctx.copy?.choices?.[step.field]?.empty !== undefined;

/** The read side of a DataStore: a value by `action.path`. */
export interface ChoiceData {
  at(path: string): JsonValue | undefined;
}

/**
 * The choice's list has been read and holds no options. A list not read yet is not empty (nothing has been asked), and a
 * value that is not a list is not either: the ordinary screen then reports it, as it always did.
 */
export function isEmptyChoice(step: FlowStep, data: ChoiceData): boolean {
  if (step.kind !== 'choose') return false;
  const list = data.at(step.options_from);
  return Array.isArray(list) && list.length === 0;
}

/**
 * The fields the ORIGINAL page presents in this state, for I6: with no options there is nothing to choose and no fact
 * about an option to show, so what the original shows is the way on, the alternatives (the original rooms page lists
 * the nearest free days as links). The empty screen is asked for only while the list is empty, so no option is hidden.
 */
export const emptyFields = (spec: EmptySpec): readonly string[] => [spec.alt.field];

/** `$data.search_rooms.nearestDates` to the action and the path under its output. */
function splitFrom(from: BindingPath): { action: string; path: string[] } {
  const [, action = '', ...path] = from.split('.');
  return { action, path };
}

export type EmptySpecResult = { readonly ok: true; readonly spec: EmptySpec } | { readonly ok: false; readonly errors: readonly SsError[] };

/** The spec of the empty screen of a choose step, or why the site spec cannot give one. */
export function buildEmptySpec(stepId: StepId, ctx: StepSpecContext): EmptySpecResult {
  const c = new Collector();
  const step = ctx.graph.steps.find((s) => s.id === stepId);
  const cc = step?.kind === 'choose' ? ctx.copy?.choices?.[step.field] : undefined;
  const empty = cc?.empty;
  if (step?.kind !== 'choose' || empty === undefined) {
    c.bad(`${stepId} has no empty screen in the site spec`);
    return { ok: false, errors: c.errors };
  }
  const { alt } = empty;
  const field = alt.field;
  const read = step.options_from.split('.')[0] ?? '';
  // The answer is one of the arguments of the read that made the list, asked by an earlier plain step (the reducer's rule).
  const asks = ctx.graph.steps.some((s) => s.kind === 'collect' && s.fields.some((f) => f.name === field && 'action' in f && f.action === read));
  if (!asks) c.bad(`${stepId}: empty alternatives answer ${field}, which is not an argument of ${read} asked by a collect step`);
  const { action, path } = splitFrom(alt.from);
  let list: Schema | undefined = ctx.actions.find((a) => a.name === action)?.outputSchema as Schema | undefined;
  if (!isSchema(list)) list = undefined;
  for (const p of path) list = sub(list, p);
  const listed = list?.['type'] === 'array' && isSchema(list['items']) ? list['items'] : undefined;
  if (listed === undefined) c.bad(`${stepId}: ${alt.from} is not a list in ${action}'s output`);
  else if (!sub(listed, field)) c.bad(`${stepId}: ${alt.from} items have no ${field}`);
  // The number of alternatives is the list's own (the choice's `n` counts its options, which are not these).
  const n = listed === undefined ? undefined : num(list?.['maxItems']);
  if (listed !== undefined && n === undefined) c.bad(`${stepId}: ${alt.from} needs maxItems in ${action}'s output`);
  if (c.errors.length > 0 || n === undefined) return { ok: false, errors: c.errors };

  const spec: EmptySpec = {
    kind: 'empty',
    step: stepId,
    title: c.key(empty.title),
    secondary: secondaryOf(step, ctx, c),
    alt: {
      field,
      action: flow('alternative'),
      legend: c.key(alt.title),
      itemsFrom: alt.from,
      row: { value: `$item.${field}` as BindingPath, label: c.key(alt.link) },
      n,
    },
  };
  if (ctx.hasCopy) for (const k of new Set(c.keys)) if (!ctx.hasCopy(k)) c.bad(`${k} is not in the copy table`);
  return c.errors.length > 0 ? { ok: false, errors: c.errors } : { ok: true, spec };
}
