// Split steps (D-64): the solver may cut one step into pages, each a ScreenPlan with `page`.
// Information parity (I6) and the complete review (I8) are properties of the whole step, so they
// are checked across all of its pages, and only once the page set itself is whole. PURE.
import type { ScreenPlan } from '../types';

export type PlanOrPages = ScreenPlan | readonly ScreenPlan[];

export const asPages = (input: PlanOrPages): readonly ScreenPlan[] => ('nodes' in input ? [input] : input);

/**
 * Why a set of plans is not exactly one step's pages. An unsplit step is one plan without `page`.
 * A split step is `count` plans, indexes 0 to count-1 once each, same step. A page that is missing
 * would hide its fields, so any gap fails.
 */
export function pageSetFaults(pages: readonly ScreenPlan[]): string[] {
  if (pages.length === 0) return ['no plan given'];
  const split = pages.filter((p) => p.page !== undefined);
  if (split.length === 0) return pages.length === 1 ? [] : ['several plans, none of them a page'];
  const out: string[] = [];
  if (split.length !== pages.length) out.push('split step mixes pages and whole plans');
  if (pages.some((p) => p.page?.count !== pages.length)) out.push('page count differs from the pages given');
  const seen = new Set(pages.map((p) => p.page?.index));
  for (let i = 0; i < pages.length; i += 1) if (!seen.has(i)) out.push(`page ${i} is missing`);
  if (new Set(pages.map((p) => p.step)).size !== 1) out.push('pages belong to different steps');
  return out;
}
