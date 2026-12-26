// The three modes of the gate (lean, large-simple, one-step): mode to preset, preset to Derived,
// Derived to tokens on the render root (technical-doc §5.1; catalog/tokens.css reads these names).
// Pure but for the root it is given. Nothing here reads or stores a profile (R6).
import { derive } from '../derive/derive';
import { DEFAULT_PRESET_ID } from '../steward/presets';
import type { Derived, NeedsMap, PresetFamily, PresetId } from '../types';
import type { RenderRoot } from './surface';

export type Mode = PresetFamily;

/** The preset each mode applies. Lean is the baseline preset (steward/presets.ts). */
export const MODE_PRESET: Readonly<Record<Mode, PresetId>> = {
  lean: DEFAULT_PRESET_ID,
  'large-simple': 'large-simple',
  'one-step': 'one-step',
};

/** The simple modes use the plain-language copy variants (`<key>.plain`) where a site wrote them. */
export const MODE_PLAIN: Readonly<Record<Mode, boolean>> = { lean: false, 'large-simple': true, 'one-step': true };

/** `needs` are measured values (calibration) layered under the preset; none by default. */
export function deriveFor(mode: Mode, needs: NeedsMap = {}, siteLocale?: string): Derived {
  // `updated` is not read by derive(); a fixed date keeps the call pure.
  return derive(
    { v: 1, preset: MODE_PRESET[mode], needs, updated: '1970-01-01' },
    siteLocale === undefined ? {} : { siteLocale },
  );
}

/**
 * Mode, contrast, motion, target size and text scale: what a catalog element reads from itself or an
 * ancestor. Also set on the dialog element, which sits outside the render root (S2).
 */
export function applyLook(root: RenderRoot, mode: Mode, derived: Derived): void {
  const t = derived.tokens;
  root.setAttribute('data-ss-mode', mode);
  root.setAttribute('data-ss-motion', t.motion);
  if (t.contrast === 'high') root.setAttribute('data-ss-theme', 'high-contrast');
  else root.removeAttribute('data-ss-theme');
  root.style.setProperty('--ss-target', `${t.targetPx}px`);
  root.style.setProperty('--ss-text-scale', String(t.textScale));
}

/** Takes the look off again: the original page, with nothing of the mode on it (T-721). Only what `applyLook` wrote. */
export function clearLook(root: RenderRoot): void {
  for (const name of ['data-ss-mode', 'data-ss-motion', 'data-ss-theme']) root.removeAttribute(name);
  for (const name of ['--ss-target', '--ss-text-scale']) root.style.removeProperty?.(name);
}

/** The look, plus language and direction, on the render root. */
export function applyTokens(root: RenderRoot, mode: Mode, derived: Derived): void {
  applyLook(root, mode, derived);
  root.setAttribute('lang', derived.tokens.locale);
  root.setAttribute('dir', derived.tokens.dir);
}
