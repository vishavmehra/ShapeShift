// The pointing check's result in the profile and in words (flow.md S-02). Pure.
//
// The tap records become one measured need, `motor.pointer`, or nothing: a poor fit (R^2 below the floor,
// too few taps, no spread) is dropped and the standard sizes stay, never a guess (steward/calibration/fit.ts).
// The words come from what the layout will actually do, `derive()`, so "about 1.9 cm wide" is the size the
// buttons really get with the visitor's mode and this measurement, not a number worked out a second time.
import type { TapRecord } from '../catalog/calibrate-parts';
import type { PointingView } from '../catalog/ss-onboard-parts';
import { CSS_PX_PER_CM, PROFILE_POINTER_MS_MAX } from '../config/thresholds';
import { derive } from '../derive/derive';
import { fitFitts } from '../steward/calibration/fit';
import type { NeedsMap, PointerAbility, PresetId } from '../types';

const KEY = 'motor.pointer';
const TENTH = 10;

const within = (ms: number): number => Math.min(PROFILE_POINTER_MS_MAX, ms);

/**
 * The fitted ability, or null when the taps do not make a trustworthy fit. A and b are kept at the most the profile can
 * hold (the schema's bound): a pointer slower than that still gets the biggest buttons, and the profile still saves.
 */
export function fitTaps(samples: readonly TapRecord[]): PointerAbility | null {
  const fit = fitFitts(samples);
  return fit.ok ? { a: within(fit.ability.a), b: within(fit.ability.b), errorRate: fit.ability.errorRate } : null;
}

/** The needs with the measured pointing set (`src: measured`), or with it taken out when `ability` is null. */
export function withPointer(needs: NeedsMap, ability: PointerAbility | null): NeedsMap {
  const rest = Object.fromEntries(Object.entries(needs).filter(([key]) => key !== KEY)) as NeedsMap;
  return ability === null ? rest : { ...rest, [KEY]: { value: ability, src: 'measured' } };
}

/** How wide the buttons will be, in words, for this mode and these needs. */
export function pointingFor(preset: PresetId, needs: NeedsMap): PointingView {
  if (needs[KEY] === undefined) return { kind: 'standard' };
  const px = derive({ v: 1, preset, needs, updated: '1970-01-01' }).tokens.targetPx;
  return { kind: 'measured', cm: Math.round((px / CSS_PX_PER_CM) * TENTH) / TENTH };
}
