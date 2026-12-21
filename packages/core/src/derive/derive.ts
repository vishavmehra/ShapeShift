// derive(profile) -> Derived (technical-doc §5.1, api-contracts §10B). Pure and total: any
// profile, including a damaged one, gives a valid Derived. Never persisted, never sent (R6).
import {
  CHUNK_LIMIT_ALL,
  CHUNK_LIMIT_FEW,
  CHUNK_LIMIT_ONE,
  FITTS_A_DEFAULT_MS,
  FITTS_B_DEFAULT_MS,
  LARGE_MODE_MIN_TARGET_PX,
  TARGET_ERROR_RATE,
  TEXT_SCALE_MAX,
  TEXT_SCALE_MIN,
} from '../config/thresholds';
import { GAP_PX, SITE_DEFAULT_LOCALE, presetDef } from '../steward/presets';
import type { Ability, ClassId, Derived, NeedKey, NeedValues, NeedsProfile, StructClass } from '../types';
import { CLASS_TABLE, resolveClass } from './classes';
import { dirOf, validLocale } from './locale';
import { targetPxForError } from './target';

export interface DeriveOptions {
  /** What the preset table calls "site" (config §10). */
  readonly siteLocale?: string;
}

/** thresholds.ts keeps "no limit" as Infinity; Derived carries it as null (JSON has no Infinity). */
const jsonLimit = (n: number): number | null => (Number.isFinite(n) ? n : null);
const CHUNK_LIMIT = {
  one: jsonLimit(CHUNK_LIMIT_ONE),
  few: jsonLimit(CHUNK_LIMIT_FEW),
  all: jsonLimit(CHUNK_LIMIT_ALL),
} as const;

/** A need's value, or undefined when absent. Tolerates a profile with no `needs` at all. */
function need<K extends NeedKey>(p: NeedsProfile, k: K): NeedValues[K] | undefined {
  return (p.needs as Partial<NeedsProfile['needs']> | undefined)?.[k]?.value as NeedValues[K] | undefined;
}

const nonNegative = (x: unknown, fallback: number): number =>
  typeof x === 'number' && Number.isFinite(x) && x >= 0 ? x : fallback;
/** A finite number clamped to [TEXT_SCALE_MIN, TEXT_SCALE_MAX]; anything else is the preset's. */
const textScaleOf = (x: unknown, fallback: number): number =>
  typeof x === 'number' && Number.isFinite(x) ? Math.min(TEXT_SCALE_MAX, Math.max(TEXT_SCALE_MIN, x)) : fallback;
const pick = <T extends string>(x: unknown, allowed: readonly T[]): T | undefined =>
  allowed.find((a) => a === x);

function structure(p: NeedsProfile, baseId: ClassId, isScreenReader: boolean): { id: ClassId; s: StructClass } {
  const base = CLASS_TABLE[baseId];
  const chunking = pick(need(p, 'cognition.chunking'), ['one', 'few', 'all'] as const);
  // The screen-reader rule is the most specific, so it is applied last: all, list, free.
  if (isScreenReader && need(p, 'perception.visual') === 'none') return { id: 'C1', s: CLASS_TABLE.C1 };
  if (chunking === undefined || chunking === base.chunking) return { id: baseId, s: base };
  const id = resolveClass({ ...base, chunking }, baseId);
  return { id, s: CLASS_TABLE[id] };
}

export function derive(profile: NeedsProfile, opts: DeriveOptions = {}): Derived {
  const presetId = profile.preset;
  const preset = presetDef(presetId);
  const { id: classId, s: structural } = structure(profile, preset.classId, presetId === 'screen-reader');

  const pointer = need(profile, 'motor.pointer');
  const measured = pointer !== undefined && pointer !== null && typeof pointer === 'object';
  const errorRate = measured && Number.isFinite(pointer.errorRate)
    ? Math.min(1, Math.max(0, pointer.errorRate))
    : TARGET_ERROR_RATE;

  // Leaving lean (a chunking need on a lean preset) moves the floor to the large-mode size.
  const leftLean = CLASS_TABLE[preset.classId].chunking === 'all' && structural.chunking !== 'all';
  const floor = leftLean ? Math.max(preset.targetPx, LARGE_MODE_MIN_TARGET_PX) : preset.targetPx;
  const targetPx = measured ? Math.max(floor, targetPxForError(errorRate)) : floor;

  const siteLocale = validLocale(opts.siteLocale, SITE_DEFAULT_LOCALE);
  const locale = validLocale(need(profile, 'language.read'), preset.locale ?? siteLocale);

  const ability: Ability = {
    fittsA: measured ? nonNegative(pointer.a, FITTS_A_DEFAULT_MS) : FITTS_A_DEFAULT_MS,
    fittsB: measured ? nonNegative(pointer.b, FITTS_B_DEFAULT_MS) : FITTS_B_DEFAULT_MS,
    errorRate,
    chunkLimit: CHUNK_LIMIT[structural.chunking],
  };

  return {
    v: 1,
    structural,
    classId,
    tokens: {
      targetPx,
      textScale: textScaleOf(need(profile, 'presentation.text_scale'), preset.textScale),
      contrast: pick(need(profile, 'presentation.contrast'), ['normal', 'high'] as const) ?? preset.contrast,
      motion: pick(need(profile, 'presentation.motion'), ['full', 'reduced'] as const) ?? preset.motion,
      spacing: GAP_PX[structural.chunking],
      locale,
      dir: dirOf(locale),
    },
    ability,
  };
}
