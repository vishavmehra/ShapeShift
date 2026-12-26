// F-03 (flow.md section 8): a live audit that finds a violation does not end the visit. The shell tries the next
// screen it can offer in order: the next elite layout (a variant the build-time search keeps), then the lean list
// (the plainest layout every site has), and only when none passes the original page is shown. Fail closed: a screen
// is shown only when this very plan passed the audit; a plan that was refused, or whose audit threw, is never shown.
// Pure and total. Builds are lazy, so a rung that is not needed is never solved. Nothing here reads content: the
// result names the rungs tried (a closed set), not the screens.

/** The ladder, best first. `elite` is the layouts the build shipped for the same class and window (audit/next-elite.ts), one attempt each, so `tried` may name it more than once; a site that ships none offers nothing there. */
export type Rung = 'chosen' | 'elite' | 'lean';

export interface Attempt<P> {
  readonly rung: Rung;
  /** The plan this rung offers, or undefined when it has nothing to offer (no elite variants). May throw: that rung fails. */
  readonly build: () => P | undefined;
}

export type Fallback<P> =
  | { readonly shown: true; readonly rung: Rung; readonly plan: P; readonly tried: readonly Rung[] }
  | { readonly shown: false; readonly tried: readonly Rung[] };

/**
 * The first rung whose plan passes `audit`, in order. `keyOf` (the plan hash) skips a rung whose plan is the same as one
 * already refused, so the lean list is not audited twice when it is the plan that just failed. `tried` lists the rungs
 * that were audited, in order, for a span.
 */
export async function showFirstAudited<P>(attempts: readonly Attempt<P>[], audit: (plan: P) => Promise<boolean>, keyOf?: (plan: P) => string): Promise<Fallback<P>> {
  const tried: Rung[] = [];
  const refused = new Set<string>();
  for (const attempt of attempts) {
    let plan: P | undefined;
    try {
      plan = attempt.build();
    } catch {
      continue; // this rung cannot be built: go to the next
    }
    if (plan === undefined) continue;
    const key = keyOf?.(plan);
    if (key !== undefined && refused.has(key)) continue;
    tried.push(attempt.rung);
    let passed = false;
    try {
      passed = await audit(plan);
    } catch {
      passed = false; // an audit that could not finish is not a pass
    }
    if (passed) return { shown: true, rung: attempt.rung, plan, tried };
    if (key !== undefined) refused.add(key);
  }
  return { shown: false, tried };
}
