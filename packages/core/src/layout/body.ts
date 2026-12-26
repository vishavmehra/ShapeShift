// What a screen kind puts between its heading and its buttons. Pure; every string is a copy key or a
// binding path from the spec (I4); components come from the loaded catalog only (I1).
//   form    one unit per field; cards may add a "more" control after the field.
//   review  one unit per group: a group is never split, merged, reordered or dropped (I8).
//   info    no units: it is one page, so its text blocks and details are all "last page" content.
//   empty   one unit, the nearest alternatives of a choice with no options (T-742).
import type { MoreDetail, ScreenNode } from '../types';
import type { FieldMetric } from './chunk';
import { COMPONENT, moreNode, node, planAlt, planField } from './nodes';
import type { FieldPlan } from './nodes';
import type { CatalogView, EmptySpec, ReviewSpec, SolverSpec, SolveError, InfoSpec, StepSpec } from './spec';
import type { StructClass } from '../types';

export interface Body {
  /** One metric per splittable unit, in order. Empty means the screen is a single page. */
  readonly metrics: readonly FieldMetric[];
  /** The nodes of units `from` to `to - 1`. */
  readonly slice: (from: number, to: number) => ScreenNode[];
  /** After the last page's units: nodes and the hidden field paths they count (`plan.moreDetails`). */
  readonly last: { readonly nodes: readonly ScreenNode[]; readonly moreDetails: readonly MoreDetail[] };
}

export type BodyResult =
  | { readonly ok: true; readonly body: Body }
  | { readonly ok: false; readonly reason: SolveError; readonly detail: string };

const fail = (reason: SolveError, detail: string): BodyResult => ({ ok: false, reason, detail });
const NONE = { nodes: [], moreDetails: [] } as const;

function formBody(step: StepSpec, cls: StructClass, cat: CatalogView): BodyResult {
  const fields: FieldPlan[] = [];
  for (const f of step.fields) {
    const got = planField(f, cls, cat);
    if (!got.ok) return fail(got.reason, got.detail);
    fields.push(got.plan);
  }
  return {
    ok: true,
    body: {
      metrics: fields.map((f) => f.metric),
      slice: (from, to) => fields.slice(from, to).flatMap((f) => [f.node, ...(f.more ? [f.more] : [])]),
      last: NONE,
    },
  };
}

function reviewBody(step: ReviewSpec, cat: CatalogView): BodyResult {
  if (!cat.components.has(COMPONENT.review)) return fail('no-component', COMPONENT.review);
  const ids = new Set(step.groups.map((g) => g.id));
  // A review with nothing to show, an empty group or a repeated id cannot be shown whole.
  if (step.groups.length === 0 || ids.size !== step.groups.length || step.groups.some((g) => g.lines.length === 0)) {
    return fail('bad-spec', step.step);
  }
  return {
    ok: true,
    body: {
      // Each line is a row, and a Change control is one more.
      metrics: step.groups.map((g) => ({ rows: g.lines.length + (g.change === undefined ? 0 : 1), options: 0 })),
      slice: (from, to) => [node(COMPONENT.review, { groups: step.groups.slice(from, to) })],
      last: NONE,
    },
  };
}

function infoBody(step: InfoSpec, cat: CatalogView): BodyResult {
  const { blocks, details } = step;
  if (blocks.length > 0 && !cat.components.has(COMPONENT.textBlock)) return fail('no-component', COMPONENT.textBlock);
  // Details are counted or they are not hidden: no disclosure component, no details.
  if (details !== undefined && !cat.components.has(COMPONENT.more)) return fail('no-component', COMPONENT.more);
  if (details !== undefined && details.fields.length === 0) return fail('bad-spec', step.step);
  const text = blocks.map((b) => node(COMPONENT.textBlock, { text: b.text, params: b.params }));
  return {
    ok: true,
    body: {
      metrics: [],
      slice: () => [],
      last: {
        nodes: [...text, ...(details === undefined ? [] : [moreNode(details.text)])],
        moreDetails: details?.fields ?? [],
      },
    },
  };
}

/** One unit, the alternatives: the heading and Back are the solver's, so the page is those three and nothing else. */
function emptyBody(step: EmptySpec, cat: CatalogView): BodyResult {
  const got = planAlt(step.alt, cat);
  if (!got.ok) return fail(got.reason, got.detail);
  return { ok: true, body: { metrics: [got.plan.metric], slice: (from, to) => (from < 1 && to > 0 ? [got.plan.node] : []), last: NONE } };
}

export function bodyOf(step: SolverSpec, cls: StructClass, cat: CatalogView): BodyResult {
  switch (step.kind) {
    case 'review':
      return reviewBody(step, cat);
    case 'info':
      return infoBody(step, cat);
    case 'empty':
      return emptyBody(step, cat);
    default:
      return formBody(step, cls, cat);
  }
}
