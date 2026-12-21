// Plan cache (architecture §6 "Plan cache (local)"; config §8 PLAN_CACHE_DAYS, §10D
// PLAN_CACHE_MAX_ENTRIES). In memory and pure apart from the injected clock; writing it to
// IndexedDB is the storage layer's job. The key is the RFC 8785 canonical JSON of every input the
// solver reads, so equal inputs share an entry and any difference (including the catalog major)
// forces a re-solve.
//
// R6 WARNING: the key embeds the Fitts values from `derived.ability`. It is safe in memory; do not
// write it to storage as is (hash it, or bin the ability first). Raised in the solver-layout report.
import canonicalize from 'canonicalize';
import { PLAN_CACHE_DAYS, PLAN_CACHE_MAX_ENTRIES } from '../config/thresholds';
import type { ScreenPlan } from '../types';
import type { SolveInput, Solved } from './spec';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Canonical JSON of the solver input minus `source` (where a plan came from never changes it). */
export function planKey(input: SolveInput): string {
  const { step, derived, catalog, viewportHeightPx } = input;
  const { ability } = derived;
  const key = {
    step,
    class: derived.classId,
    tokens: derived.tokens,
    // Infinity (lean: no chunk limit) is not JSON; name it.
    ability: { ...ability, chunkLimit: Number.isFinite(ability.chunkLimit) ? ability.chunkLimit : 'none' },
    catalog: { major: catalog.major, components: [...catalog.components].sort() },
    viewportHeightPx,
  };
  return canonicalize(key) ?? '';
}

export interface PlanCache {
  /** A fresh entry with every plan marked `cache`, or undefined. */
  get(key: string): Solved | undefined;
  set(key: string, solved: Solved): void;
  readonly size: number;
}

export function createPlanCache(now: () => number): PlanCache {
  const entries = new Map<string, { at: number; solved: Solved }>();
  const ttl = PLAN_CACHE_DAYS * DAY_MS;
  return {
    get(key) {
      const e = entries.get(key);
      if (e === undefined) return undefined;
      if (now() - e.at >= ttl) {
        entries.delete(key);
        return undefined;
      }
      const plans: ScreenPlan[] = e.solved.plans.map((p) => ({ ...p, source: 'cache' }));
      return { ...e.solved, plans };
    },
    set(key, solved) {
      entries.delete(key); // re-insert so the oldest entry is always first
      entries.set(key, { at: now(), solved });
      while (entries.size > PLAN_CACHE_MAX_ENTRIES) {
        const oldest = entries.keys().next();
        if (oldest.done) break;
        entries.delete(oldest.value);
      }
    },
    get size() {
      return entries.size;
    },
  };
}
