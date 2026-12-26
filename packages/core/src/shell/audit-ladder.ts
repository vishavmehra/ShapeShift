// F-03 (flow.md section 8): a screen the surface refuses (the live audit found a violation, or a check failed) does not end the visit.
// The ladder, best first: the chosen plan, each elite layout the build shipped for the same class and window (nearest niche first, one attempt per layout:
// audit/next-elite.ts), then the lean page of the same step; only when all are refused does the shell fail open. A screen is shown only when its own
// show resolved (the surface audits before it commits), so a refused plan is never on screen. Every elite was checked by `checkPlan` for this visitor
// before it got here (screens.ts `offers`), and `show` runs the I5 gate on it. Content-free: nothing here reads a word. The order is audit/fallback.ts's.
// ponytail: the elite rung offers the page at the chosen page's index; a layout with fewer pages offers its last. Next/Back stay on the chosen layout's pages.
import type { ScreenPlan } from '../types';

/** `ScreenRefused` (dom-surface.ts) carries its rule names in `errors`; a duck check keeps this file free of DOM imports. */
export const wasRefused = (e: unknown): boolean => e instanceof Error && Array.isArray((e as { errors?: unknown }).errors);

export interface Offer<IO> {
  readonly plan: ScreenPlan;
  readonly io: IO;
}

/**
 * Shows `chosen`; when the surface refuses it, tries each `elites(chosen)` layout in order, then what `lean()` offers (each with its own `io`). Resolves once a plan is on screen.
 * Both are asked only after a refusal, and `lean` only after every elite was refused. Throws the first error when none could be shown, so the caller fails open exactly
 * as before. An error that is not a refusal ends it at once.
 */
export async function showOrFallBack<IO>(
  chosen: ScreenPlan,
  io: IO,
  lean: () => Promise<Offer<IO> | undefined>,
  show: (plan: ScreenPlan, io: IO) => Promise<void>,
  elites?: (refused: ScreenPlan) => Promise<readonly Offer<IO>[]>,
): Promise<void> {
  try {
    return await show(chosen, io);
  } catch (first) {
    if (!wasRefused(first)) throw first;
    // A plan that is the very one already refused would only be refused again: never asked twice.
    const asked = new Set([JSON.stringify(chosen)]);
    const rungs: (() => Promise<readonly Offer<IO>[]>)[] = [
      async () => (await elites?.(chosen)) ?? [],
      async () => {
        const offered = await lean();
        return offered === undefined ? [] : [offered];
      },
    ];
    for (const rung of rungs) {
      for (const offered of await rung()) {
        const key = JSON.stringify(offered.plan);
        if (asked.has(key)) continue;
        asked.add(key);
        try {
          return await show(offered.plan, offered.io);
        } catch (e) {
          if (!wasRefused(e)) throw first; // the first refusal is the one reported
        }
      }
    }
    throw first;
  }
}
