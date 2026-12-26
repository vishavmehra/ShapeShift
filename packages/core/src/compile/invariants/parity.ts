// I6 Information parity, "simpler, never less" (technical-doc §5.5, design-doc P3): every field
// of the original step is shown or listed under More details, and a plan with hidden details
// renders their count. Fields compare by leaf name (see plan-walk `shownFields`). PURE.
import { pathOf } from '../../types';
import { pageSetFaults } from '../pages';
import type { PlanOrPages } from '../pages';
import { asPages } from '../pages';
import { lastSegment, shownFields } from '../plan-walk';
import type { CopyMap } from '../plan-walk';
import { resultOf, violation } from '../violation';
import type { InvariantResult } from '../violation';

/** Catalog element that renders the hidden-details count (accessibility.md §5.9). */
export const MORE_DETAILS = 'ss-more-details';
export const HIDDEN_COUNT = '$hidden.count';

export interface ParityContext {
  /** Leaf names of every field the original step presents. */
  readonly originalFields: readonly string[];
  readonly copy?: CopyMap;
}

/**
 * Across all pages of the step: a field shown on any page counts, and every page that lists
 * hidden details renders their count. A single page of a split step is rejected on its own.
 */
export function checkParity(input: PlanOrPages, ctx: ParityContext): InvariantResult {
  const pages = asPages(input);
  const faults = pageSetFaults(pages);
  if (faults.length > 0) return resultOf(faults.map((f) => violation('I6', f)));
  const shown = new Set(pages.flatMap((p) => [...shownFields(p, ctx.copy)]));
  const hidden = new Set(pages.flatMap((p) => p.moreDetails.map((d) => lastSegment(pathOf(d)))));
  const errors = ctx.originalFields
    .filter((f) => !shown.has(f) && !hidden.has(f))
    .map((f) => violation('I6', `field ${f} is neither shown nor under More details`));
  pages.forEach((p, i) => {
    const counted = p.nodes.some((n) => n.c === MORE_DETAILS && n.count === HIDDEN_COUNT);
    if (p.moreDetails.length > 0 && !counted) {
      errors.push(violation('I6', `page ${i}: hidden details exist but their count is not rendered`));
    }
  });
  return resultOf(errors);
}
