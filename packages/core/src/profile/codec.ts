// The NeedsProfile on its way in and out of storage (technical-doc §3.1, §3.4). Pure.
// `parseProfile` is the one gate: whatever a decrypted blob holds, only a profile that passes comes out,
// built fresh from the known fields, so nothing unknown (and no `__proto__`) is carried along.
import { PROFILE_MAX_BYTES, PROFILE_POINTER_MS_MAX, TEXT_SCALE_MAX, TEXT_SCALE_MIN } from '../config/thresholds';
import { migrateProfile } from '../migrate';
import { isPresetId } from '../steward/presets';
import type { IsoDate, NeedKey, NeedsMap, NeedsProfile, NeedSource } from '../types';

export type ParseResult =
  | { readonly ok: true; readonly profile: NeedsProfile }
  /** `future`: a newer version wrote it, so it is ignored and onboarding is offered (flow.md F-09). */
  | { readonly ok: false; readonly reason: 'future' | 'invalid' };

const SOURCES: readonly NeedSource[] = ['user', 'measured', 'browser'];
const MODALITIES: readonly string[] = ['keyboard', 'touch', 'voice', 'head', 'switch'];
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const LOCALE = /^[a-z]{2}(-[A-Z]{2})?$/;

const oneOf =
  (...values: readonly string[]) =>
  (x: unknown): boolean =>
    typeof x === 'string' && values.includes(x);
const bool = (x: unknown): boolean => typeof x === 'boolean';
const isRecord = (x: unknown): x is Readonly<Record<string, unknown>> => typeof x === 'object' && x !== null && !Array.isArray(x);
const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
/** A closed object: exactly these keys, no more (profile.schema.json says additionalProperties false everywhere). */
const closed = (x: Readonly<Record<string, unknown>>, keys: readonly string[]): boolean => Object.keys(x).every((k) => keys.includes(k));
const ms = (x: unknown): boolean => num(x) && x >= 0 && x <= PROFILE_POINTER_MS_MAX;

/** One check per need key (api-contracts §10A). A key missing here cannot be stored. */
const VALID = {
  'perception.visual': oneOf('full', 'low-vision', 'none'),
  'perception.auditory': oneOf('full', 'limited', 'none'),
  'motor.pointer': (x) => isRecord(x) && closed(x, ['a', 'b', 'errorRate']) && ms(x['a']) && ms(x['b']) && num(x['errorRate']) && x['errorRate'] >= 0 && x['errorRate'] <= 1,
  'motor.input': (x) => Array.isArray(x) && x.length <= MODALITIES.length && x.every((m) => typeof m === 'string' && MODALITIES.includes(m)),
  'cognition.chunking': oneOf('one', 'few', 'all'),
  'cognition.memory_support': bool,
  'language.read': (x) => typeof x === 'string' && LOCALE.test(x),
  'literacy.level': oneOf('standard', 'plain'),
  'presentation.text_scale': (x) => num(x) && x >= TEXT_SCALE_MIN && x <= TEXT_SCALE_MAX,
  'presentation.contrast': oneOf('normal', 'high'),
  'presentation.motion': oneOf('full', 'reduced'),
  'timing.extended': bool,
  'confirmation.level': oneOf('standard', 'teach-back'),
} as const satisfies Readonly<Record<NeedKey, (x: unknown) => boolean>>;

const isNeedKey = (k: string): k is NeedKey => Object.hasOwn(VALID, k);

function parseNeeds(raw: unknown): NeedsMap | null {
  if (!isRecord(raw)) return null;
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(raw)) {
    if (!isNeedKey(key) || !isRecord(entry) || !closed(entry, ['value', 'src'])) return null;
    const { value, src } = entry;
    if (!SOURCES.includes(src as NeedSource) || !VALID[key](value)) return null;
    out[key] = { value, src };
  }
  return out as NeedsMap;
}

export function parseProfile(raw: unknown): ParseResult {
  const migrated = migrateProfile(raw);
  if (!migrated.ok) return { ok: false, reason: migrated.reason === 'future' ? 'future' : 'invalid' };
  const value = migrated.value;
  if (!isRecord(value)) return { ok: false, reason: 'invalid' };
  if (!closed(value, ['v', 'preset', 'needs', 'share', 'updated'])) return { ok: false, reason: 'invalid' };
  const { preset, share, updated } = value;
  const needs = parseNeeds(value['needs']);
  if (needs === null || typeof updated !== 'string' || !DATE.test(updated)) return { ok: false, reason: 'invalid' };
  if (preset !== undefined && !isPresetId(preset)) return { ok: false, reason: 'invalid' };
  if (share !== undefined && typeof share !== 'boolean') return { ok: false, reason: 'invalid' };
  return {
    ok: true,
    profile: {
      v: 1,
      needs,
      updated: updated as IsoDate,
      ...(preset === undefined ? {} : { preset }),
      ...(share === undefined ? {} : { share }),
    },
  };
}

/** The bytes to encrypt, or `null` when the profile is over the size limit (config §10D). */
export function encodeProfile(profile: NeedsProfile): Uint8Array<ArrayBuffer> | null {
  const bytes = new TextEncoder().encode(JSON.stringify(profile));
  return bytes.length <= PROFILE_MAX_BYTES ? bytes : null;
}

export function decodeProfile(bytes: Uint8Array): ParseResult {
  try {
    return parseProfile(JSON.parse(new TextDecoder().decode(bytes)));
  } catch {
    return { ok: false, reason: 'invalid' };
  }
}

/** Today as `YYYY-MM-DD` (UTC): the `updated` field. */
export const isoDay = (now: Date): IsoDate => now.toISOString().slice(0, 10) as IsoDate;
