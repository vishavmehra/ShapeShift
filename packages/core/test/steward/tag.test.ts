// privacy.md §10C / §10I.2 and R6: the tag is `[preset: <family>, <ll-CC>] ` or empty, and nothing
// else about the profile can reach it.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { PRESET_PREFIX_MAX_CHARS } from '../../src/config/thresholds';
import { SITE_DEFAULT_LOCALE } from '../../src/steward/presets';
import { buildTag } from '../../src/steward/tag';
import { PRESET_FAMILIES, PRESET_IDS, type NeedsMap, type NeedsProfile, type PresetFamily, type PresetId } from '../../src/types';
import { hostileProfileArb, profileArb } from '../derive/arbitraries';

const TAG_RE = /^\[preset: (lean|large-simple|one-step), [a-z]{2}-[A-Z]{2}\] $/;

const make = (preset: PresetId | undefined, needs: NeedsMap = {}, share?: boolean): NeedsProfile => ({
  v: 1,
  needs,
  updated: '2027-01-02',
  ...(preset === undefined ? {} : { preset }),
  ...(share === undefined ? {} : { share }),
});

// privacy.md §10C. The two `-hi` presets are not in that table; they take their base family.
const FAMILY: Record<PresetId, PresetFamily> = {
  'screen-reader': 'lean',
  'keyboard-fast': 'lean',
  'low-vision-zoom': 'lean',
  'large-simple': 'large-simple',
  'large-simple-hi': 'large-simple',
  'bright-sun': 'large-simple',
  'one-hand': 'large-simple',
  'second-language': 'large-simple',
  'plain-words': 'large-simple',
  'high-contrast': 'large-simple',
  'hands-free-head': 'large-simple',
  'read-aloud': 'large-simple',
  'voice-first': 'large-simple',
  'one-step': 'one-step',
  'one-step-hi': 'one-step',
  calm: 'one-step',
};

describe('buildTag', () => {
  it.each(PRESET_IDS)('%s maps to its privacy family and the site locale', (id) => {
    expect(buildTag(make(id))).toMatch(TAG_RE);
    expect(buildTag(make(id, { 'language.read': { value: 'en-IN', src: 'user' } }))).toBe(`[preset: ${FAMILY[id]}, en-IN] `);
  });

  it('high-risk presets reveal only the family (hands-free-head, screen-reader)', () => {
    expect(buildTag(make('hands-free-head'))).toContain('large-simple');
    expect(buildTag(make('hands-free-head'))).not.toContain('hands-free');
    expect(buildTag(make('screen-reader'))).toContain('lean');
    expect(buildTag(make('screen-reader'))).not.toContain('screen');
  });

  it('is empty when sharing is off, by argument or by profile', () => {
    expect(buildTag(make('large-simple'), false)).toBe('');
    expect(buildTag(make('large-simple', {}, false))).toBe('');
    expect(buildTag(make('large-simple', {}, true), true)).toMatch(TAG_RE);
  });

  it('is empty without a preset and for ids that are not presets', () => {
    expect(buildTag(make(undefined))).toBe('');
    for (const bogus of ['constructor', '__proto__', 'toString', 'LARGE-SIMPLE', '', 'large-simple '])
      expect(buildTag({ ...make(undefined), preset: bogus as PresetId })).toBe('');
  });

  it('uses a bare language with the default region, and the hi presets default to hi-IN', () => {
    const lang = (v: string) => make('one-step', { 'language.read': { value: v, src: 'user' } });
    expect(buildTag(lang('hi'))).toBe(`[preset: one-step, hi-${SITE_DEFAULT_LOCALE.slice(3)}] `);
    expect(buildTag(make('large-simple-hi'))).toBe('[preset: large-simple, hi-IN] ');
  });

  it('a hostile language value cannot reach the tag', () => {
    for (const v of ['en-IN] [preset: lean', 'EN-in', 'en_IN', '<script>', 'a'.repeat(500), 'en-IN\n', '']) {
      const t = buildTag(make('large-simple', { 'language.read': { value: v, src: 'user' } }));
      expect(t).toBe(`[preset: large-simple, ${SITE_DEFAULT_LOCALE}] `);
    }
  });

  it('output is the pattern or empty, within the visible prefix limit, for any profile', () => {
    for (const arb of [profileArb, hostileProfileArb]) {
      fc.assert(
        fc.property(arb, fc.boolean(), (p, share) => {
          const t = buildTag(p, share);
          expect(t === '' || TAG_RE.test(t)).toBe(true);
          expect(t.length).toBeLessThanOrEqual(PRESET_PREFIX_MAX_CHARS);
        }),
        { numRuns: 500 },
      );
    }
  });

  it('no profile field other than preset and language.read ever changes the tag (R6 leak test)', () => {
    fc.assert(
      fc.property(profileArb, profileArb, (p, q) => {
        const lang = p.needs['language.read'];
        const keep: NeedsMap = lang === undefined ? {} : { 'language.read': lang };
        // Same preset and language, everything else swapped for another random profile's needs.
        const others = Object.entries(q.needs).filter(([k]) => k !== 'language.read');
        const rest = { ...Object.fromEntries(others), ...keep } as NeedsMap;
        const a = buildTag({ ...p, needs: p.needs });
        const b = buildTag({ ...p, needs: keep });
        const c = buildTag({ ...p, needs: rest });
        expect(b).toBe(a);
        expect(c).toBe(a);
      }),
      { numRuns: 500 },
    );
  });

  it('carries no digit from ability values: only locale-free characters of the family and region', () => {
    fc.assert(
      fc.property(profileArb, (p) => {
        expect(buildTag(p)).not.toMatch(/\d/);
      }),
    );
  });

  it('only three family words exist', () => {
    expect([...PRESET_FAMILIES].sort()).toEqual(['large-simple', 'lean', 'one-step']);
  });
});
