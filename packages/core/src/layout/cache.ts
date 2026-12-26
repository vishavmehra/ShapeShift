// Plan cache (architecture §6 "Plan cache (local)"; config §8 PLAN_CACHE_DAYS, §10D
// PLAN_CACHE_MAX_ENTRIES). In memory and pure apart from the injected clock; writing it to
// IndexedDB is the storage layer's job. The key is the RFC 8785 canonical JSON of every input the
// solver reads, so equal inputs share an entry and any difference (including the catalog version, D-72)
// forces a re-solve.
//
// R6 (security review S3-13): the key is safe by construction. It holds only what the solver reads,
// and the Fitts values only as bin numbers (ability-bins.ts), never as measured values; the other
// profile-derived tokens (locale, contrast, motion, text scale) and errorRate are not in it at all.
// Binning, not a hash: WebCrypto digest is async, and a hash of a small-range value can be
// guessed back, while a bin cannot be narrowed below its range. Still memory-only (D-50).
import canonicalize from 'canonicalize';
import { PLAN_CACHE_DAYS, PLAN_CACHE_MAX_ENTRIES } from '../config/thresholds';
import type { ScreenPlan } from '../types';
import { binAbility } from './ability-bins';
import type { FieldSpec, SolveInput, Solved } from './spec';

const DAY_MS = 24 * 60 * 60 * 1000;

/** A form field without `vault`: where an answer is stored never changes the plan (R6). */
const layoutOf = (f: FieldSpec): object => Object.fromEntries(Object.entries(f).filter(([k]) => k !== 'vault'));

/** Canonical JSON of every solver input, minus `source` (where a plan came from never changes it). */
export function planKey(input: SolveInput): string {
  const { step, derived, catalog, viewportHeightPx, hold } = input;
  const { aBin, bBin } = binAbility(derived.ability);
  const key = {
    step: step.kind === 'review' || step.kind === 'info' || step.kind === 'empty' ? step : { ...step, fields: step.fields.map(layoutOf) },
    class: derived.classId,
    structural: derived.structural,
    targetPx: derived.tokens.targetPx,
    spacing: derived.tokens.spacing,
    chunkLimit: derived.ability.chunkLimit, // null (no limit) for lean, which is JSON
    aBin,
    bBin,
    catalog: { version: catalog.version, components: [...catalog.components].sort() },
    viewportHeightPx,
    // Copy keys and bindings only; absent (not undefined) when no hold is live.
    ...(hold === undefined ? {} : { hold }),
  };
  return canonicalize(key) ?? '';
}

export interface PlanCache {
  /** A fresh entry with every plan marked `cache`, or undefined. */
  get(key: string): Solved | undefined;
  set(key: string, solved: Solved): void;
  /** Forget every entry. "Forget me" runs this (controller/wipe.ts `clear`): a cached plan came from one visitor's look. */
  clear(): void;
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
    clear() {
      entries.clear();
    },
    get size() {
      return entries.size;
    },
  };
}
