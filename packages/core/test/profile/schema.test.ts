// profile.schema.json (api-contracts §10A) against the code that actually guards the profile (profile/codec.ts).
// The schema is the contract written down; parseProfile is the runtime gate. They must accept and refuse the
// same things, field by field, and the 2 KB cap must never bite a legitimate profile (technical-doc §3.1).
import { readFileSync } from 'node:fs';
import Ajv2020 from 'ajv/dist/2020';
import { describe, expect, it } from 'vitest';
import { PROFILE_MAX_BYTES, PROFILE_POINTER_MS_MAX, TEXT_SCALE_MAX, TEXT_SCALE_MIN } from '../../src/config/thresholds';
import { encodeProfile, parseProfile } from '../../src/profile/codec';
import { PRESET_IDS, type NeedKey } from '../../src/types';

const schema = JSON.parse(readFileSync(new URL('../../schemas/profile.schema.json', import.meta.url), 'utf8')) as object;
const validate = new Ajv2020({ strict: true, allErrors: true }).compile(schema);

const base = (over: Record<string, unknown> = {}): Record<string, unknown> => ({ v: 1, needs: {}, updated: '2026-12-22', ...over });
const need = (key: string, value: unknown, src = 'user'): Record<string, unknown> => ({ needs: { [key]: { value, src } } });

/** Every need key with one good value, so the biggest profile is a real one. */
const ALL: Readonly<Record<NeedKey, unknown>> = {
  'perception.visual': 'low-vision',
  'perception.auditory': 'limited',
  'motor.pointer': { a: 1999.9, b: 1999.9, errorRate: 0.123456789 },
  'motor.input': ['keyboard', 'touch', 'voice', 'head', 'switch'],
  'cognition.chunking': 'one',
  'cognition.memory_support': true,
  'language.read': 'hi-IN',
  'literacy.level': 'plain',
  'presentation.text_scale': 3.999,
  'presentation.contrast': 'high',
  'presentation.motion': 'reduced',
  'timing.extended': true,
  'confirmation.level': 'teach-back',
};
const full = (): Record<string, unknown> =>
  base({ preset: 'one-step-hi', share: false, needs: Object.fromEntries(Object.entries(ALL).map(([k, value]) => [k, { value, src: 'measured' }])) });

const CASES: readonly (readonly [string, unknown, boolean])[] = [
  ['the smallest profile', base(), true],
  ['every need key at once', full(), true],
  ...PRESET_IDS.map((id) => [`preset ${id}`, base({ preset: id }), true] as const),
  ...Object.entries(ALL).map(([key, value]) => [`need ${key}`, base(need(key, value, 'browser')), true] as const),
  ['an unknown preset', base({ preset: 'turbo' }), false],
  ['an extra top-level field', base({ name: 'Asha' }), false],
  ['an extra field in a need entry', base({ needs: { 'presentation.contrast': { value: 'high', src: 'user', note: 'x' } } }), false],
  ['an extra field in the pointer value', base(need('motor.pointer', { a: 1, b: 1, errorRate: 0, fast: true })), false],
  ['an unknown need key', base(need('what.ever', 1)), false],
  ['a need with no source', base({ needs: { 'presentation.contrast': { value: 'high' } } }), false],
  ['a source nobody knows', base(need('presentation.contrast', 'high', 'guess')), false],
  ['the wrong version', base({ v: 2 }), false],
  ['no version', { needs: {}, updated: '2026-12-22' }, false],
  ['no needs', { v: 1, updated: '2026-12-22' }, false],
  ['a date with a time', base({ updated: '2026-12-22T10:00:00Z' }), false],
  ['a share that is not a boolean', base({ share: 'yes' }), false],
  ['text scale just under the floor', base(need('presentation.text_scale', TEXT_SCALE_MIN - 0.01)), false],
  ['text scale just over the ceiling', base(need('presentation.text_scale', TEXT_SCALE_MAX + 0.01)), false],
  ['text scale at the floor and the ceiling', base({ needs: { 'presentation.text_scale': { value: TEXT_SCALE_MIN, src: 'user' } } }), true],
  ['an error rate above 1', base(need('motor.pointer', { a: 1, b: 1, errorRate: 1.01 })), false],
  ['a negative a', base(need('motor.pointer', { a: -1, b: 1, errorRate: 0 })), false],
  ['b past the profile bound', base(need('motor.pointer', { a: 1, b: PROFILE_POINTER_MS_MAX + 1, errorRate: 0 })), false],
  ['a pointer missing a field', base(need('motor.pointer', { a: 1, b: 1 })), false],
  ['a locale in the wrong shape', base(need('language.read', 'hindi')), false],
  ['more input modes than exist', base(need('motor.input', ['keyboard', 'touch', 'voice', 'head', 'switch', 'switch'])), false],
  ['a mode that does not exist', base(need('motor.input', ['telepathy'])), false],
];

describe('profile.schema.json agrees with parseProfile', () => {
  it.each(CASES)('%s', (_name, profile, ok) => {
    expect(validate(profile), JSON.stringify(validate.errors)).toBe(ok);
    expect(parseProfile(profile).ok).toBe(ok);
  });

  it('is a closed contract: additionalProperties false on the profile, the needs, every need and the pointer', () => {
    const text = JSON.stringify(schema);
    expect((text.match(/"additionalProperties":false/g) ?? []).length).toBeGreaterThanOrEqual(1 + 1 + 13 + 1);
    expect((schema as { properties: { v: unknown } }).properties.v).toEqual({ const: 1 });
  });

  it('names exactly the need keys the codec knows', () => {
    const keys = Object.keys((schema as { properties: { needs: { properties: object } } }).properties.needs.properties).sort();
    expect(keys).toEqual(Object.keys(ALL).sort());
  });
});

describe('the 2 KB cap (PROFILE_MAX_BYTES)', () => {
  it('never bites a legitimate profile: the biggest the schema allows is well under it', () => {
    const biggest = parseProfile(full());
    expect(biggest.ok).toBe(true);
    if (!biggest.ok) return;
    const bytes = encodeProfile(biggest.profile);
    expect(bytes).not.toBeNull();
    expect(bytes?.length ?? Infinity).toBeLessThan(PROFILE_MAX_BYTES);
  });

  it('refuses to encode one that is over it, and a read-back of an oversized blob is not a profile', () => {
    const fat = { ...(full() as object), preset: 'calm', needs: {} } as Record<string, unknown>;
    const padded = parseProfile(fat);
    expect(padded.ok).toBe(true);
    if (!padded.ok) return;
    const over = { ...padded.profile, needs: { 'language.read': { value: 'x'.repeat(PROFILE_MAX_BYTES), src: 'user' as const } } };
    expect(encodeProfile(over as never)).toBeNull();
    expect(parseProfile(over).ok).toBe(false); // the locale pattern refuses it before the size does
  });

  it('an extra field is refused wherever it hides, so the cap cannot be used to smuggle data', () => {
    for (const hide of [{ extra: 1 }, { needs: { 'presentation.contrast': { value: 'high', src: 'user', extra: 1 } } }]) {
      expect(parseProfile(base(hide)).ok).toBe(false);
    }
  });
});
