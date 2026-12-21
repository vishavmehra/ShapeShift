// The 16 presets and their defaults (config-and-thresholds.md §10; privacy.md §10C for the tag
// family). Presets are named by what they do, not by condition. This file is the one home for
// preset numbers (thresholds.ts header, config §11D). Leaf module: imports only types and
// thresholds, so `derive` can read it without a cycle.
import { LARGE_MODE_MIN_TARGET_PX, MIN_TARGET_PX } from '../config/thresholds';
import { PRESET_IDS, type ClassId, type PresetFamily, type PresetId } from '../types';

export type SpeechDefault = 'off' | 'on' | 'optional';

export interface PresetDef {
  readonly classId: ClassId;
  /** The only value of this preset that may leave the device (privacy.md §10C). */
  readonly family: PresetFamily;
  /** Default tap target, px. Calibration can only raise it (derive/target.ts). */
  readonly targetPx: number;
  readonly textScale: number;
  /** BCP-47; `null` means "the site's locale" (config §10 "site"). */
  readonly locale: string | null;
  readonly speech: SpeechDefault;
  readonly teachBack: SpeechDefault;
  readonly contrast: 'normal' | 'high';
  readonly motion: 'full' | 'reduced';
}

/** The locale the preset table calls "site", used when a site does not say otherwise. */
export const SITE_DEFAULT_LOCALE = 'en-IN';

/** Used when a profile names no preset: the lean baseline (identical values to `keyboard-fast`). */
export const DEFAULT_PRESET_ID: PresetId = 'keyboard-fast';

/**
 * Gap between controls by chunking: lean, large-and-simple, one-step (config §5 `--ss-gap`).
 * Mirrors catalog/tokens.css; a test compares the two so they cannot drift.
 */
export const GAP_PX: Readonly<Record<'all' | 'few' | 'one', number>> = { all: 8, few: 16, one: 24 };

const T56 = 56;
const T72 = 72;
const T80 = 80;

interface Row {
  readonly c: ClassId;
  readonly f: PresetFamily;
  readonly t: number;
  readonly x: number;
  readonly loc?: string;
  readonly speech?: SpeechDefault;
  readonly tb?: SpeechDefault;
  readonly hc?: true;
  readonly calm?: true;
}

// Class, tap target and text scale are config §10; the family column is privacy.md §10C.
// `hc` (high contrast) and `calm` (reduced motion) are not in the §10 table: derived from the
// preset names, listed as a doc gap in the solver-layout report.
const ROWS: Readonly<Record<PresetId, Row>> = {
  'screen-reader': { c: 'C1', f: 'lean', t: MIN_TARGET_PX, x: 1 },
  'keyboard-fast': { c: 'C1', f: 'lean', t: MIN_TARGET_PX, x: 1 },
  'large-simple': { c: 'C3', f: 'large-simple', t: LARGE_MODE_MIN_TARGET_PX, x: 1.125 },
  'large-simple-hi': { c: 'C3', f: 'large-simple', t: LARGE_MODE_MIN_TARGET_PX, x: 1.125, loc: 'hi-IN' },
  'one-step': { c: 'C6', f: 'one-step', t: LARGE_MODE_MIN_TARGET_PX, x: 1.125, tb: 'on' },
  'one-step-hi': { c: 'C6', f: 'one-step', t: LARGE_MODE_MIN_TARGET_PX, x: 1.125, loc: 'hi-IN', tb: 'on' },
  'bright-sun': { c: 'C3', f: 'large-simple', t: LARGE_MODE_MIN_TARGET_PX, x: 1.25, hc: true },
  'one-hand': { c: 'C10', f: 'large-simple', t: T72, x: 1.125 },
  'second-language': { c: 'C3', f: 'large-simple', t: LARGE_MODE_MIN_TARGET_PX, x: 1.125 },
  'plain-words': { c: 'C4', f: 'large-simple', t: T56, x: 1.125, speech: 'optional' },
  'low-vision-zoom': { c: 'C1', f: 'lean', t: T56, x: 1.5 },
  'high-contrast': { c: 'C3', f: 'large-simple', t: LARGE_MODE_MIN_TARGET_PX, x: 1.125, hc: true },
  'read-aloud': { c: 'C5', f: 'large-simple', t: LARGE_MODE_MIN_TARGET_PX, x: 1.125, speech: 'on' },
  'hands-free-head': { c: 'C10', f: 'large-simple', t: T80, x: 1.125 },
  'voice-first': { c: 'C5', f: 'large-simple', t: LARGE_MODE_MIN_TARGET_PX, x: 1.125, speech: 'on' },
  calm: { c: 'C6', f: 'one-step', t: LARGE_MODE_MIN_TARGET_PX, x: 1.125, tb: 'optional', calm: true },
};

function toDef(r: Row): PresetDef {
  return {
    classId: r.c,
    family: r.f,
    targetPx: r.t,
    textScale: r.x,
    locale: r.loc ?? null,
    speech: r.speech ?? 'off',
    teachBack: r.tb ?? 'off',
    contrast: r.hc ? 'high' : 'normal',
    motion: r.calm ? 'reduced' : 'full',
  };
}

export const PRESETS: Readonly<Record<PresetId, PresetDef>> = Object.fromEntries(
  PRESET_IDS.map((id) => [id, toDef(ROWS[id])]),
) as Record<PresetId, PresetDef>;

/** True only for the 16 known ids (own keys, so `constructor` and `__proto__` are rejected). */
export function isPresetId(x: unknown): x is PresetId {
  return typeof x === 'string' && Object.hasOwn(PRESETS, x);
}

/** The definition for a preset, or the lean baseline when the id is missing or unknown. */
export function presetDef(id: unknown): PresetDef {
  return isPresetId(id) ? PRESETS[id] : PRESETS[DEFAULT_PRESET_ID];
}
