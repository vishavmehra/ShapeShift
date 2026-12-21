// I3 Runtime-owned commitment, widened by D-34 from irreversible to every non-read action
// (technical-doc §5.5, decisions.md D-34). PURE.
// A control bound to a write or irreversible action is allowed only when (a) the port routes
// that effect level through the runtime confirmation, and (b) the screen belongs to the flow step
// that owns the action (see `ownedActions`), so no other screen offers a path around the review
// and the dialog.
import type { ActionContract, ActionName, Effect, FlowStep, ScreenPlan } from '../../types';
import { actionPaths, flowActionName } from '../plan-walk';
import { resultOf, violation } from '../violation';
import type { InvariantResult } from '../violation';

export type ConfirmRoute = 'confirm' | 'direct';

/** D-34: `items.some((i) => i.effect !== 'read')` is confirmed. Callers pass the port's own rule. */
export const D34_ROUTE = (effect: Effect): ConfirmRoute => (effect === 'read' ? 'direct' : 'confirm');

export interface CommitmentContext {
  readonly actions: ReadonlyMap<ActionName, ActionContract>;
  /** The FlowGraph step that `plan.step` names, or `undefined` when it names none. */
  readonly step: FlowStep | undefined;
  /** The step `step.next` names, when it exists: its write or irreversible action may be fired from here. */
  readonly next?: FlowStep | undefined;
  /** How `ports/direct-action-port` routes each effect level. */
  readonly routeOf: (effect: Effect) => ConfirmRoute;
  /** Writes a step may offer beyond its own action and undo (for example `extend_hold`). */
  readonly alsoOwned?: ReadonlySet<ActionName>;
}

/**
 * Non-read actions a screen may trigger: its own step's action (and undo), the action a review
 * screen is `for` (the Book button sits on the review, flow.md S-12), and the action of the
 * write or irreversible step it leads into (the hold button, S-11).
 */
export function ownedActions(
  step: FlowStep | undefined,
  next?: FlowStep,
  extra?: ReadonlySet<ActionName>,
): ReadonlySet<ActionName> {
  const owned = new Set<ActionName>(extra ?? []);
  // Undo belongs to the write screen itself; a lead-in screen offers only the action.
  if (step?.kind === 'write' && step.undo !== undefined) owned.add(step.undo);
  for (const s of [step, next]) {
    if (s?.kind === 'write' || s?.kind === 'irreversible') owned.add(s.action);
  }
  if (step?.kind === 'review') owned.add(step.for);
  return owned;
}

export function checkCommitment(plan: ScreenPlan, ctx: CommitmentContext): InvariantResult {
  const owned = ownedActions(ctx.step, ctx.next, ctx.alsoOwned);
  const stepOk = ctx.step !== undefined && ctx.step.id === plan.step;
  // On a split step (D-64) the commit control sits on the last page only: the visitor has been
  // through every page of the review before anything can fire.
  const lastPage = plan.page === undefined || plan.page.index === plan.page.count - 1;
  const errors = plan.nodes.flatMap((node, i) =>
    actionPaths(node).flatMap((path) => {
      const name = flowActionName(path);
      const contract = name === undefined ? undefined : ctx.actions.get(name);
      if (name === undefined || contract === undefined || contract.effect === 'read') return [];
      const at = `node ${i} (${contract.effect})`;
      const out: string[] = [];
      if (ctx.routeOf(contract.effect) !== 'confirm') out.push(`${at}: effect has a direct execute path`);
      if (!stepOk || !owned.has(name)) out.push(`${at}: action bound outside the step that owns it`);
      if (!lastPage) out.push(`${at}: action bound before the last page of its step`);
      return out;
    }),
  );
  return resultOf(errors.map((detail) => violation('I3', detail)));
}
