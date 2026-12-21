// I8 Complete review, no hidden fee (technical-doc §5.5, design-doc §6): a review screen shows
// every `reviewDetails` field and every price field of the current quote. A fee the original
// page had and the plan drops is harm, so the check is exact, not a threshold. PURE.
import { asPages, pageSetFaults } from '../pages';
import type { PlanOrPages } from '../pages';
import { shownFields } from '../plan-walk';
import type { CopyMap } from '../plan-walk';
import { resultOf, violation } from '../violation';
import type { InvariantResult } from '../violation';

export interface ReviewContext {
  /** The site's `reviewDetails` keys for the irreversible action (api-contracts §10C). */
  readonly reviewDetails: readonly string[];
  /** Price-typed fields of the current quote: `priceFieldsOf(outputSchema, quote)`. */
  readonly priceFields: readonly string[];
  /** `reviewDetails` key to data field, where they differ (for example `cancellation`). */
  readonly aliases?: Readonly<Record<string, string>>;
  readonly copy?: CopyMap;
}

/**
 * Fields only count when the plan's own nodes show them: More details does not satisfy I8. For a
 * split review (D-64) the lines may sit on any page, but all pages must be present.
 */
export function checkCompleteReview(input: PlanOrPages, ctx: ReviewContext): InvariantResult {
  const pages = asPages(input);
  const faults = pageSetFaults(pages);
  if (faults.length > 0) return resultOf(faults.map((f) => violation('I8', f)));
  const shown = new Set(pages.flatMap((p) => [...shownFields(p, ctx.copy)]));
  const required = new Set([...ctx.reviewDetails.map((k) => ctx.aliases?.[k] ?? k), ...ctx.priceFields]);
  const errors = [...required]
    .filter((f) => !shown.has(f))
    .map((f) => violation('I8', `review is missing ${f}`));
  return resultOf(errors);
}
