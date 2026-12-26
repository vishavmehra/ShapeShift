// The elite rung of the live-audit fallback (flow.md F-03; T-236, T-257): the screen that was refused is replaced, before the lean page, by each
// other layout the build searched for the same structural class and window (audit/next-elite.ts), nearest motor-slope bin first. One offer per layout:
// the page at the chosen page's index (a layout with fewer pages offers its last). Every offer has been through `checkPlan` for THIS visitor
// (screens.ts `offers`); the I5 gate (signed record, else live audit) runs when the surface shows it, so an elite is never trusted here.
// Only a plain screen has elites: one with an error summary, a hold line or an empty-choice screen was not drawn from a shipped layout.
import { planHash } from '../compile/plan-hash';
import type { Derived, FlowStep, ScreenPlan } from '../types';
import type { FlowState } from '../flow/state';
import type { Offer } from './audit-ladder';
import type { ScreenSource } from './surface';

export interface EliteAsk<IO> {
  readonly screens: ScreenSource;
  readonly step: FlowStep | undefined;
  readonly derived: Derived;
  readonly state: FlowState;
  /** The pages of the layout that was refused, and the one on show. */
  readonly pages: readonly ScreenPlan[];
  readonly page: number;
  readonly io: IO;
  /** False when the screen carries something a shipped layout does not (error summary, hold line, empty choice). */
  readonly plain: boolean;
}

export async function eliteOffers<IO>(a: EliteAsk<IO>): Promise<readonly Offer<IO>[]> {
  if (!a.plain || a.step === undefined || a.screens.offers === undefined) return [];
  const refused = await Promise.all(a.pages.map((p) => planHash(p)));
  const layouts = await a.screens.offers(a.step, a.derived, a.state, refused);
  return layouts.flatMap((pages) => {
    const plan = pages[Math.min(a.page, pages.length - 1)];
    return plan === undefined ? [] : [{ plan, io: a.io }];
  });
}
