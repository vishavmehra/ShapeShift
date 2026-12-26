// Preset and mode: the three modes a visitor sees (lean, large-simple, one-step) are the three preset
// families (steward/presets.ts). A saved preset may be finer than its mode (`screen-reader`,
// `bright-sun`); choosing the mode it already belongs to must not lose that. Pure.
import { DEFAULT_PRESET_ID, PRESETS } from '../steward/presets';
import type { PresetFamily, PresetId } from '../types';

/** The preset a mode applies when the visitor has no finer one. Same table as shell/modes.ts MODE_PRESET (a test keeps them equal). */
export const FAMILY_PRESET: Readonly<Record<PresetFamily, PresetId>> = {
  lean: DEFAULT_PRESET_ID,
  'large-simple': 'large-simple',
  'one-step': 'one-step',
};

/** The mode a preset belongs to; the lean baseline when there is none. */
export const familyOf = (preset: PresetId | undefined): PresetFamily => PRESETS[preset ?? DEFAULT_PRESET_ID].family;

/** The preset for a chosen mode: the current one if it is already in that mode, else the mode's own. */
export const presetFor = (family: PresetFamily, current?: PresetId): PresetId =>
  current !== undefined && familyOf(current) === family ? current : FAMILY_PRESET[family];

/** Whether a preset has a pointer to size for: screen reader friendly is read aloud and driven by keys, so it has no pointing line and no check. */
export const hasPointing = (preset: PresetId): boolean => preset !== 'screen-reader';
