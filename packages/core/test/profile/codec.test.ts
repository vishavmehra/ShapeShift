import { describe, expect, it } from 'vitest';
import { PROFILE_MAX_BYTES } from '../../src/config/thresholds';
import { decodeProfile, encodeProfile, isoDay, parseProfile } from '../../src/profile/codec';
import { FAMILY_PRESET, familyOf, presetFor } from '../../src/profile/family';
import { MODE_PRESET } from '../../src/shell/modes';
import type { IsoDate, NeedsProfile } from '../../src/types';

const good = (extra: Record<string, unknown> = {}): unknown => ({
  v: 1,
  needs: { 'presentation.contrast': { value: 'high', src: 'user' } },
  preset: 'large-simple',
  share: false,
  updated: '2026-12-22',
  ...extra,
});

describe('parseProfile', () => {
  it('accepts a good profile and builds a fresh object', () => {
    const r = parseProfile(good());
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.profile).toEqual(good());
  });

  it('accepts one with only the required fields', () => {
    expect(parseProfile({ v: 1, needs: {}, updated: '2026-12-22' }).ok).toBe(true);
  });

  it('says "future" for a newer version and "invalid" for the rest', () => {
    expect(parseProfile(good({ v: 2 }))).toEqual({ ok: false, reason: 'future' });
    for (const bad of [null, 'x', [], {}, good({ v: 'one' }), good({ updated: 'yesterday' }), good({ preset: 'nope' }), good({ share: 'yes' })]) {
      expect(parseProfile(bad)).toEqual({ ok: false, reason: 'invalid' });
    }
  });

  it('rejects unknown fields, unknown need keys and bad need values', () => {
    expect(parseProfile(good({ name: 'Asha' })).ok).toBe(false);
    expect(parseProfile(good({ needs: { 'what.ever': { value: 1, src: 'user' } } })).ok).toBe(false);
    expect(parseProfile(good({ needs: { 'presentation.contrast': { value: 'neon', src: 'user' } } })).ok).toBe(false);
    expect(parseProfile(good({ needs: { 'presentation.contrast': { value: 'high', src: 'guess' } } })).ok).toBe(false);
    expect(parseProfile(good({ needs: { 'presentation.text_scale': { value: 0.5, src: 'user' } } })).ok).toBe(false);
    expect(parseProfile(good({ needs: { 'motor.pointer': { value: { a: 1, b: 1, errorRate: 2 }, src: 'measured' } } })).ok).toBe(false);
  });

  it('does not carry a __proto__ key along', () => {
    const polluted = JSON.parse('{"v":1,"needs":{},"updated":"2026-12-22","__proto__":{"x":1}}') as unknown;
    expect(parseProfile(polluted).ok).toBe(false);
    const r = parseProfile(JSON.parse('{"v":1,"needs":{},"updated":"2026-12-22"}'));
    expect(r.ok && Object.getPrototypeOf(r.profile)).toBe(Object.prototype);
  });

  it('accepts the finer screen-reader preset', () => {
    expect(parseProfile(good({ preset: 'screen-reader' })).ok).toBe(true);
  });
});

describe('encode and decode', () => {
  it('round-trips', () => {
    const p = (parseProfile(good()) as { profile: NeedsProfile }).profile;
    const bytes = encodeProfile(p);
    expect(bytes).not.toBeNull();
    const back = decodeProfile(bytes as Uint8Array);
    expect(back.ok && back.profile).toEqual(p);
  });

  it('refuses a profile over the size limit', () => {
    const big = { v: 1, needs: {}, updated: 'x'.repeat(PROFILE_MAX_BYTES + 1) as IsoDate } as NeedsProfile;
    expect(encodeProfile(big)).toBeNull();
  });

  it('turns garbage bytes into invalid, never a throw', () => {
    expect(decodeProfile(new Uint8Array([0xff, 0x00, 0x7b]))).toEqual({ ok: false, reason: 'invalid' });
  });

  it('writes the day in UTC', () => {
    expect(isoDay(new Date('2026-12-22T23:59:59Z'))).toBe('2026-12-22');
  });
});

describe('family', () => {
  it('maps each mode to the same preset the shell uses', () => {
    expect(FAMILY_PRESET).toEqual(MODE_PRESET);
  });

  it('keeps a finer preset inside its own mode and switches otherwise', () => {
    expect(familyOf(undefined)).toBe('lean');
    expect(familyOf('screen-reader')).toBe('lean');
    expect(presetFor('lean', 'screen-reader')).toBe('screen-reader');
    expect(presetFor('one-step', 'screen-reader')).toBe('one-step');
    expect(presetFor('large-simple')).toBe('large-simple');
  });
});
