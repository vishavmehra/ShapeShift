// Coarse ability for the solver (R6, security review S3-13). The solver reads the visitor's Fitts
// values only through these bins, so the plan cache key can hold bin numbers instead of raw
// values, and a cache hit is exactly what `solve` would return. Pure and synchronous.
//
// A bin is the nearest whole multiple of the preset default (FITTS_A_DEFAULT_MS, FITTS_B_DEFAULT_MS),
// so the default itself is bin 1. Rounding never decreases, so a larger b never gets a lower bin
// and the solver stays monotonic in b (PR-05). Many values share a bin, so the key cannot be
// turned back into the measured value, only into a range of it.
import { FITTS_A_DEFAULT_MS, FITTS_B_DEFAULT_MS } from '../config/thresholds';
import type { Ability } from '../types';

/** The default value's own bin, used for a missing, negative or non-finite value. */
export const DEFAULT_BIN = 1;

const binOf = (x: number, unit: number): number =>
  Number.isFinite(x) && x >= 0 ? Math.round(x / unit) : DEFAULT_BIN;

export interface AbilityBins {
  readonly aBin: number;
  readonly bBin: number;
  /** The values the solver costs with: the bin's multiple of the default, in ms. */
  readonly a: number;
  readonly b: number;
}

export function binAbility(ability: Pick<Ability, 'fittsA' | 'fittsB'>): AbilityBins {
  const aBin = binOf(ability.fittsA, FITTS_A_DEFAULT_MS);
  const bBin = binOf(ability.fittsB, FITTS_B_DEFAULT_MS);
  return { aBin, bBin, a: aBin * FITTS_A_DEFAULT_MS, b: bBin * FITTS_B_DEFAULT_MS };
}
