// What a refused Continue says (D-129, WCAG 3.3.1). The flow decides a press is refused; this turns the
// problems into words from copy keys only, never from a model or from the value the visitor typed (R4,
// R6). PURE. The screen is drawn again with a catalog `ss-error-summary` node, so it passes the same
// checks and the same audit as any other screen; the entries are assigned after it is committed.
import type { CopyKey, SafeText, ScreenNode, ScreenPlan } from '../types';

export type Reason = 'required' | 'invalid';

/** A field the press could not use, and why. Never the value. */
export interface FieldProblem {
  readonly field: string;
  readonly reason: Reason;
}

/** The words for one problem, already resolved. */
export interface FieldError {
  readonly field: string;
  readonly text: SafeText;
}

/** The site's own heading key, else the engine's. A site may define `error.summary.title`; the engine never does (key clash). */
export const SUMMARY_KEYS = { site: 'error.summary.title', engine: 'field.error.summary' } as const;
/** Generic messages with the field's label in them, for a field the site wrote no words for. */
export const GENERIC_KEYS: Readonly<Record<Reason, string>> = { required: 'field.error.required', invalid: 'field.error.invalid' };

/** The site's own words for a field and reason: `error.<field>.required` or `error.<field>.invalid`. */
export const siteKey = (field: string, reason: Reason): string => `error.${field}.${reason}`;

/** The same page with the summary first. The entries are not in the plan: they come after the commit. */
export function withSummary(plan: ScreenPlan, key: CopyKey): ScreenPlan {
  const node: ScreenNode = { c: 'ss-error-summary', text: key };
  return { ...plan, nodes: [node, ...plan.nodes.filter((n) => n.c !== 'ss-error-summary')] };
}

type Resolve = (key: string, values?: Readonly<Record<string, string>>) => SafeText | undefined;

/** The label key a plan gives a field: its input's `label`, or a list's `legend`. */
export function labelKeyOf(plan: ScreenPlan, field: string): CopyKey | undefined {
  const node = plan.nodes.find((n) => n.bind?.field === field);
  return node?.label ?? node?.legend;
}

/**
 * One FieldError per problem that has words: the site's `error.<field>.<reason>`, else the generic
 * message with the field's label. A problem with neither is left out, and the caller still has the
 * summary heading, so the press is never silent.
 */
export function describeProblems(problems: readonly FieldProblem[], plan: ScreenPlan, text: Resolve): FieldError[] {
  const seen = new Set<string>();
  const out: FieldError[] = [];
  for (const { field, reason } of problems) {
    if (seen.has(field)) continue;
    seen.add(field);
    const own = text(siteKey(field, reason));
    const label = labelKeyOf(plan, field);
    const labelText = label === undefined ? undefined : text(label);
    const words = own ?? (labelText === undefined ? undefined : text(GENERIC_KEYS[reason], { label: labelText }));
    if (words !== undefined) out.push({ field, text: words });
  }
  return out;
}
