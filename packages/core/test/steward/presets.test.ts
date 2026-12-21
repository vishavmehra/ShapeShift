// config-and-thresholds.md §10 (preset defaults) and §5 (gap per mode, mirrored in tokens.css).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CLASS_TABLE } from '../../src/derive/classes';
import { LARGE_MODE_MIN_TARGET_PX, MIN_TARGET_PX, TARGET_SIZES_PX } from '../../src/config/thresholds';
import { GAP_PX, PRESETS, isPresetId, presetDef } from '../../src/steward/presets';
import { PRESET_FAMILIES, PRESET_IDS, type PresetId } from '../../src/types';

// §10 table: [id, chunking of its class, target px, text scale, locale or null for "site", speech, teach-back]
const TABLE: readonly (readonly [PresetId, 'all' | 'few' | 'one', number, number, string | null, string, string])[] = [
  ['screen-reader', 'all', 44, 1, null, 'off', 'off'],
  ['keyboard-fast', 'all', 44, 1, null, 'off', 'off'],
  ['large-simple', 'few', 64, 1.125, null, 'off', 'off'],
  ['large-simple-hi', 'few', 64, 1.125, 'hi-IN', 'off', 'off'],
  ['one-step', 'one', 64, 1.125, null, 'off', 'on'],
  ['one-step-hi', 'one', 64, 1.125, 'hi-IN', 'off', 'on'],
  ['bright-sun', 'few', 64, 1.25, null, 'off', 'off'],
  ['one-hand', 'few', 72, 1.125, null, 'off', 'off'],
  ['second-language', 'few', 64, 1.125, null, 'off', 'off'],
  ['plain-words', 'few', 56, 1.125, null, 'optional', 'off'],
  ['low-vision-zoom', 'all', 56, 1.5, null, 'off', 'off'],
  ['high-contrast', 'few', 64, 1.125, null, 'off', 'off'],
  ['read-aloud', 'few', 64, 1.125, null, 'on', 'off'],
  ['hands-free-head', 'few', 80, 1.125, null, 'off', 'off'],
  ['voice-first', 'few', 64, 1.125, null, 'on', 'off'],
  ['calm', 'one', 64, 1.125, null, 'off', 'optional'],
];

describe('presets', () => {
  it('has exactly the 16 documented presets', () => {
    expect(Object.keys(PRESETS).sort()).toEqual([...PRESET_IDS].sort());
    expect(TABLE.map((r) => r[0]).sort()).toEqual([...PRESET_IDS].sort());
  });

  it.each(TABLE)('%s matches the §10 table', (id, chunking, target, text, locale, speech, teachBack) => {
    const p = PRESETS[id];
    expect(CLASS_TABLE[p.classId].chunking).toBe(chunking);
    expect([p.targetPx, p.textScale, p.locale, p.speech, p.teachBack]).toEqual([target, text, locale, speech, teachBack]);
  });

  it('every target is the lean floor or an allowed size, and never under the floor', () => {
    for (const p of Object.values(PRESETS)) {
      expect(p.targetPx).toBeGreaterThanOrEqual(MIN_TARGET_PX);
      expect([MIN_TARGET_PX, ...TARGET_SIZES_PX]).toContain(p.targetPx);
    }
  });

  it('large-mode presets keep the large-mode floor, except the documented plain-words 56', () => {
    for (const [id, p] of Object.entries(PRESETS)) {
      if (CLASS_TABLE[p.classId].chunking !== 'all' && id !== 'plain-words') {
        expect(p.targetPx).toBeGreaterThanOrEqual(LARGE_MODE_MIN_TARGET_PX);
      }
    }
  });

  it('every family is one of the three tag words', () => {
    for (const p of Object.values(PRESETS)) expect(PRESET_FAMILIES).toContain(p.family);
  });

  it('isPresetId accepts only own keys', () => {
    expect(isPresetId('calm')).toBe(true);
    for (const x of ['constructor', '__proto__', 'hasOwnProperty', 42, null, undefined]) expect(isPresetId(x)).toBe(false);
    expect(presetDef('nope')).toBe(PRESETS['keyboard-fast']);
  });

  it('GAP_PX matches --ss-gap in catalog/tokens.css (lean, large-simple, one-step)', () => {
    const css = readFileSync(new URL('../../src/catalog/tokens.css', import.meta.url), 'utf8');
    const gaps = [...css.matchAll(/--ss-gap:\s*(\d+)px/g)].map((m) => Number(m[1]));
    expect(gaps.slice(0, 3)).toEqual([GAP_PX.all, GAP_PX.few, GAP_PX.one]);
  });
});
