// The searched layouts a site ships (`attest/build.json` for which niche each plan serves, `attest/plans.json` for the plan
// bodies), as a lookup by step and niche label (layout/niche.ts). PURE apart from the digest: core has no fetch (S1), so the
// caller hands in `readJson`. Fail-soft like the record store: a file missing, unreadable, built for another catalog, or a
// body that does not hash to its key is left out, and the shell then solves live. Nothing is trusted from here beyond
// "this is a plan the build wrote": the shell still runs `checkPlan` on it, and the I5 gate still verifies its signed record
// (or audits it live) before it is shown.
import { nextElites } from '../audit/next-elite';
import { catalogHashOf } from '../audit/record-store';
import { planHash } from '../compile/plan-hash';
import { layoutFor, type BuildEntry } from '../layout/niche';
import type { ScreenPlan, StepId } from '../types';

export interface ShippedPlans {
  /** Every page of the layout of `step` for `label`, or undefined. */
  pick(step: StepId, label: string): readonly ScreenPlan[] | undefined;
  /**
   * The layouts to try after the one for `label` was refused (T-236, audit/next-elite.ts): the same class and viewport, other motor-slope bins, nearest first,
   * each with every page. `refused` holds the plan hashes of the pages that failed. Empty when there is nothing else to offer.
   */
  elites(step: StepId, label: string, refused: readonly string[]): readonly (readonly ScreenPlan[])[];
}

export const BUILD_FILE = 'build.json';
export const PLANS_FILE = 'plans.json';

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const isEntry = (x: unknown): x is BuildEntry =>
  isRecord(x) && typeof x['planHash'] === 'string' && typeof x['step'] === 'string' && Array.isArray(x['for']) && x['for'].every((l) => typeof l === 'string');

export async function loadShipped(deps: {
  readonly readJson: (name: string) => Promise<unknown>;
  /** `catalog.schema.json`, already parsed: both files must have been written for this catalog. */
  readonly catalogSchema: unknown;
  readonly subtle?: SubtleCrypto;
}): Promise<ShippedPlans | null> {
  try {
    const [build, plans] = await Promise.all([deps.readJson(BUILD_FILE), deps.readJson(PLANS_FILE)]);
    if (!isRecord(build) || build['v'] !== 1 || !Array.isArray(build['plans']) || !isRecord(plans) || plans['v'] !== 1 || !isRecord(plans['plans'])) return null;
    const catalog = await catalogHashOf(deps.catalogSchema, deps.subtle);
    if (build['catalogHash'] !== catalog || plans['catalogHash'] !== catalog) return null;
    const entries = build['plans'].filter(isEntry);
    const bodies = new Map<string, ScreenPlan>();
    for (const [key, body] of Object.entries(plans['plans'])) {
      // `source` says where the screen came from, whatever the build wrote in the body ("live", where it was solved). It is not hashed (plan-hash.ts).
      if (isRecord(body) && (await planHash(body as unknown as ScreenPlan, deps.subtle)) === key) bodies.set(key, { ...(body as unknown as ScreenPlan), source: 'shipped' });
    }
    if (bodies.size === 0) return null;
    return {
      pick(step, label) {
        const hashes = layoutFor(entries, step, label);
        const pages = hashes?.map((h) => bodies.get(h));
        return pages !== undefined && pages.every((p): p is ScreenPlan => p !== undefined) ? pages : undefined;
      },
      elites(step, label, refused) {
        return nextElites(entries, step, label, refused).flatMap((layout) => {
          const pages = layout.hashes.map((h) => bodies.get(h));
          return pages.every((p): p is ScreenPlan => p !== undefined) ? [pages] : [];
        });
      },
    };
  } catch {
    return null;
  }
}
