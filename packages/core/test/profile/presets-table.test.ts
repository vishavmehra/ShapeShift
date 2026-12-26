// Every preset, once: its mode, its name and its description (CN-26, "map the finer presets correctly").
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MODE_OWN_PRESETS } from '../../src/catalog/ss-preferences-parts';
import { FAMILY_PRESET, familyOf, hasPointing, presetFor } from '../../src/profile/family';
import { PRESETS } from '../../src/steward/presets';
import { PRESET_FAMILIES, PRESET_IDS } from '../../src/types';

const copy = JSON.parse(readFileSync(new URL('../../src/copy/en.json', import.meta.url), 'utf8')) as Record<string, { text?: string }>;
const key = (id: string, part: 'name' | 'hint'): string => `preset.${id.replaceAll('-', '_')}.${part}`;

describe('the 16 presets and the 3 modes', () => {
  it.each(PRESET_IDS)('%s belongs to the mode its table row says, and keeps it when that mode is chosen again', (id) => {
    expect(familyOf(id)).toBe(PRESETS[id].family);
    expect(presetFor(PRESETS[id].family, id)).toBe(id);
  });

  it.each(PRESET_IDS)('%s gives way to the mode\'s own preset when another mode is chosen', (id) => {
    for (const family of PRESET_FAMILIES.filter((f) => f !== familyOf(id))) expect(presetFor(family, id)).toBe(FAMILY_PRESET[family]);
  });

  it.each(PRESET_IDS)('%s has a name and a description in the copy table, and no condition in its name', (id) => {
    for (const part of ['name', 'hint'] as const) expect(copy[key(id, part)]?.text, key(id, part)).toMatch(/\S/);
    expect(copy[key(id, 'name')]?.text).not.toMatch(/blind|deaf|disab|impair|tremor|dyslex|autis|adhd|parkinson|palsy/i);
  });

  it('the presets the settings page names by their mode are exactly the modes\' own', () => {
    expect([...MODE_OWN_PRESETS].sort()).toEqual(Object.values(FAMILY_PRESET).sort());
  });

  it('only screen reader friendly has no pointing line', () => {
    expect(PRESET_IDS.filter((id) => !hasPointing(id))).toEqual(['screen-reader']);
  });
});
