// The preset tag (privacy.md §10C, §10I.2; api-contracts §10K). The ONLY presentation signal that
// leaves the device (R6), and only visibly. Output is exactly `[preset: <family>, <ll-CC>] `
// (trailing space) or the empty string. It is built from two closed sets only: the three family
// words from the preset table and a locale that passed the profile pattern. No ability value, no
// preset name and no other profile field can reach it.
import { coarseLocale } from '../derive/locale';
import type { NeedsProfile, RegionLocale, StewardTag } from '../types';
import { SITE_DEFAULT_LOCALE, isPresetId, presetDef } from './presets';

/**
 * @param share the visitor's switch; also honours `profile.share === false` (default is on).
 * Returns '' when sharing is off, the profile has no (valid) preset, or anything is off-pattern.
 */
export function buildTag(profile: NeedsProfile, share: boolean = true): StewardTag | '' {
  if (share === false || profile.share === false) return '';
  const id = profile.preset;
  if (!isPresetId(id)) return '';
  const def = presetDef(id);
  const raw = (profile.needs as Partial<NeedsProfile['needs']> | undefined)?.['language.read']?.value;
  const locale = coarseLocale(raw, def.locale ?? SITE_DEFAULT_LOCALE) as RegionLocale;
  return `[preset: ${def.family}, ${locale}] `;
}
