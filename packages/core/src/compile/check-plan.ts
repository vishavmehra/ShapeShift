// The synchronous part of the compile pipeline (technical-doc §5.5): Ajv validate, then every
// invariant that needs only the plan and its context: I1, I2, I3, I6, I7, I8, plus the text
// references of I4. Text resolution with fidelity (`text/resolve`), the sandbox render and I5
// (`audit/gate`) follow, because they are async or need the DOM. All violations are collected, so
// one run reports everything wrong with a plan.
import type { ScreenPlan, SsError } from '../types';
import { checkCatalogOnly } from './invariants/catalog-only';
import { checkCommitment } from './invariants/commitment';
import type { CommitmentContext } from './invariants/commitment';
import { checkCompleteReview } from './invariants/complete-review';
import type { ReviewContext } from './invariants/complete-review';
import { checkTextRefs } from './invariants/fidelity';
import { checkHonestLabels } from './invariants/honest-labels';
import { checkParity } from './invariants/parity';
import { checkBindings } from './invariants/typed-bindings';
import type { BindingContext } from './invariants/typed-bindings';
import type { CopyMap } from './plan-walk';
import { validatePlan } from './validate';
import type { Checked, ValidateFn } from './validate';
import { violation } from './violation';

export interface PlanContext {
  /** Element names of the loaded catalog (`catalogAllowlist`). */
  readonly catalog: ReadonlySet<string>;
  readonly bindings: BindingContext;
  /** `actions` is shared with `bindings`. */
  readonly commitment: Omit<CommitmentContext, 'actions'>;
  readonly copy: CopyMap;
  /** Every page of the step when `plan.page` is set (D-64), this one included; I6 and I8 judge the whole step. */
  readonly pages?: readonly ScreenPlan[];
  /** Leaf names of every field the original step presents (I6); `[]` when it presents none. */
  readonly originalFields: readonly string[];
  /** Required when the step is a review step; its absence then fails closed (I8). */
  readonly review?: Omit<ReviewContext, 'copy'>;
}

export function checkPlan(input: unknown, validate: ValidateFn, ctx: PlanContext): Checked<ScreenPlan> {
  const shape = validatePlan(input, validate);
  if (!shape.ok) return shape;
  const plan = shape.value;
  // A page checked without its siblings is a set of one, which the page rules reject.
  const whole = plan.page === undefined ? plan : (ctx.pages ?? [plan]);
  const results = [
    checkCatalogOnly(plan, ctx.catalog),
    checkBindings(plan, ctx.bindings),
    checkCommitment(plan, { ...ctx.commitment, actions: ctx.bindings.actions }),
    checkParity(whole, { originalFields: ctx.originalFields, copy: ctx.copy }),
    checkHonestLabels(plan, ctx.copy),
    checkTextRefs(plan, ctx.copy),
  ];
  if (ctx.commitment.step?.kind === 'review') {
    results.push(
      ctx.review === undefined
        ? { ok: false, errors: [violation('I8', 'review step has no review context')] }
        : checkCompleteReview(whole, { ...ctx.review, copy: ctx.copy }),
    );
  }
  const errors: SsError[] = results.flatMap((r) => r.errors);
  return errors.length === 0 ? { ok: true, value: plan } : { ok: false, errors };
}
