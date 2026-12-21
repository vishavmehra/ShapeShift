// technical-doc §5.1 rules and PR-16 (derive is total over presets and random profiles).
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CLASS_TABLE } from '../../src/derive/classes';
import { derive } from '../../src/derive/derive';
import { LOCALE_RE } from '../../src/derive/locale';
import { CHUNK_LIMIT_FEW, CHUNK_LIMIT_ONE, MIN_TARGET_PX, TEXT_SCALE_MAX, TEXT_SCALE_MIN } from '../../src/config/thresholds';
import { GAP_PX, PRESETS } from '../../src/steward/presets';
import { CLASS_IDS, PRESET_IDS, type Derived, type NeedsMap, type NeedsProfile, type PresetId } from '../../src/types';
import { hostileProfileArb, profileArb } from './arbitraries';

const profile = (needs: NeedsMap, preset?: PresetId): NeedsProfile => ({
  v: 1,
  needs,
  updated: '2027-01-02',
  ...(preset === undefined ? {} : { preset }),
});

/** The shape contract of Derived (api-contracts §10B) that every output must keep. */
function expectValid(d: Derived): void {
  expect(d.v).toBe(1);
  expect(CLASS_IDS).toContain(d.classId);
  expect(d.structural).toEqual(CLASS_TABLE[d.classId]);
  const t = d.tokens;
  expect(Number.isFinite(t.targetPx) && t.targetPx >= MIN_TARGET_PX).toBe(true);
  expect(t.textScale >= TEXT_SCALE_MIN && t.textScale <= TEXT_SCALE_MAX).toBe(true);
  expect(['normal', 'high']).toContain(t.contrast);
  expect(['full', 'reduced']).toContain(t.motion);
  expect(t.spacing).toBe(GAP_PX[d.structural.chunking]);
  expect(LOCALE_RE.test(t.locale)).toBe(true);
  expect(['ltr', 'rtl']).toContain(t.dir);
  const a = d.ability;
  expect(Number.isFinite(a.fittsA) && a.fittsA >= 0).toBe(true);
  expect(Number.isFinite(a.fittsB) && a.fittsB >= 0).toBe(true);
  expect(a.errorRate >= 0 && a.errorRate <= 1).toBe(true);
  // Lean has no limit: null, not Infinity, so Derived is valid JSON (D-45).
  const limit = { one: CHUNK_LIMIT_ONE, few: CHUNK_LIMIT_FEW, all: null }[d.structural.chunking];
  expect(a.chunkLimit).toBe(limit);
}

describe('PR-16 derive is total', () => {
  it.each(PRESET_IDS)('preset %s with no needs gives its table defaults', (id) => {
    const d = derive(profile({}, id));
    expectValid(d);
    const p = PRESETS[id];
    expect(d.classId).toBe(p.classId);
    expect(d.tokens.targetPx).toBe(p.targetPx);
    expect(d.tokens.textScale).toBe(p.textScale);
  });

  it('is valid for any well-formed profile', () => {
    fc.assert(fc.property(profileArb, (p) => expectValid(derive(p))), { numRuns: 500 });
  });

  it('never throws and stays valid for hostile profile contents', () => {
    fc.assert(fc.property(hostileProfileArb, (p) => expectValid(derive(p))), { numRuns: 500 });
  });

  it('is JSON-safe: Derived survives a JSON round trip unchanged', () => {
    fc.assert(
      fc.property(profileArb, (p) => {
        const d = derive(p);
        expect(JSON.parse(JSON.stringify(d))).toEqual(d);
      }),
    );
  });

  it('is deterministic and does not mutate its input', () => {
    fc.assert(
      fc.property(profileArb, (p) => {
        const before = JSON.stringify(p);
        expect(derive(p)).toEqual(derive(structuredClone(p)));
        expect(JSON.stringify(p)).toBe(before);
      }),
    );
  });
});

describe('§5.1 rules', () => {
  it('no preset and no needs gives the lean baseline', () => {
    const d = derive(profile({}));
    expect(d.classId).toBe('C1');
    expect(d.tokens.targetPx).toBe(MIN_TARGET_PX);
    expect(d.ability.chunkLimit).toBeNull();
  });

  it.each(PRESET_IDS)('chunking=one on %s gives one-at-a-time, linear', (id) => {
    const d = derive(profile({ 'cognition.chunking': { value: 'one', src: 'user' } }, id));
    expect(d.structural.chunking).toBe('one');
    expect(d.structural.nav).toBe('linear');
    expect(d.ability.chunkLimit).toBe(CHUNK_LIMIT_ONE);
  });

  it('screen-reader with no sight gives all, list, free whatever else is asked', () => {
    const d = derive(
      profile(
        {
          'perception.visual': { value: 'none', src: 'user' },
          'cognition.chunking': { value: 'one', src: 'user' },
        },
        'screen-reader',
      ),
    );
    expect(d.structural).toMatchObject({ chunking: 'all', choice: 'list', nav: 'free' });
    expect(d.classId).toBe('C1');
  });

  it('a chunking need on a lean preset raises the floor to the large-mode size', () => {
    const d = derive(profile({ 'cognition.chunking': { value: 'few', src: 'user' } }, 'keyboard-fast'));
    expect(d.tokens.targetPx).toBe(64);
  });

  it('presentation needs override preset defaults; locale and direction follow', () => {
    const d = derive(
      profile(
        {
          'presentation.text_scale': { value: 2, src: 'user' },
          'presentation.contrast': { value: 'high', src: 'browser' },
          'presentation.motion': { value: 'reduced', src: 'browser' },
          'language.read': { value: 'ar-EG', src: 'user' },
        },
        'large-simple',
      ),
    );
    expect(d.tokens).toMatchObject({ textScale: 2, contrast: 'high', motion: 'reduced', locale: 'ar-EG', dir: 'rtl' });
  });

  it('hi presets default to hi-IN; the site locale fills "site"', () => {
    expect(derive(profile({}, 'one-step-hi')).tokens.locale).toBe('hi-IN');
    expect(derive(profile({}, 'large-simple'), { siteLocale: 'en-GB' }).tokens.locale).toBe('en-GB');
  });

  it('a worse measured miss rate never gives a smaller target', () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 1, noNaN: true }), fc.double({ min: 0, max: 1, noNaN: true }), (x, y) => {
        const [lo, hi] = x <= y ? [x, y] : [y, x];
        const at = (e: number) =>
          derive(profile({ 'motor.pointer': { value: { a: 200, b: 150, errorRate: e }, src: 'measured' } }, 'large-simple'))
            .tokens.targetPx;
        expect(at(hi)).toBeGreaterThanOrEqual(at(lo));
      }),
    );
  });

  it('text scale is clamped to [TEXT_SCALE_MIN, TEXT_SCALE_MAX]; in-range values pass through', () => {
    const at = (v: number) => derive(profile({ 'presentation.text_scale': { value: v, src: 'user' } }, 'large-simple')).tokens.textScale;
    fc.assert(
      fc.property(fc.double({ noNaN: true }), (x) => {
        const got = at(x);
        expect(got >= TEXT_SCALE_MIN && got <= TEXT_SCALE_MAX).toBe(true);
        if (Number.isFinite(x)) expect(got).toBe(Math.min(TEXT_SCALE_MAX, Math.max(TEXT_SCALE_MIN, x)));
      }),
      { numRuns: 500 },
    );
    expect([at(1e9), at(-3), at(0), at(2.5)]).toEqual([TEXT_SCALE_MAX, TEXT_SCALE_MIN, TEXT_SCALE_MIN, 2.5]);
    expect(at(Number.NaN)).toBe(PRESETS['large-simple'].textScale); // not a number: the preset's own
  });

  it('a damaged pointer need falls back to defaults instead of leaking NaN', () => {
    const bad = { a: Number.NaN, b: -5, errorRate: Number.POSITIVE_INFINITY };
    const d = derive(profile({ 'motor.pointer': { value: bad, src: 'measured' } }, 'one-hand'));
    expectValid(d);
  });
});
