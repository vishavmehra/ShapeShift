// Locale helpers shared by derive and the preset tag. Pure. A locale from a profile is only ever
// used after it matches `LOCALE_RE` (api-contracts §10A pattern), so odd text cannot travel.
import { SITE_DEFAULT_LOCALE } from '../steward/presets';

/** Language with an optional region: `hi`, `hi-IN`. Same pattern as the profile schema. */
export const LOCALE_RE = /^[a-z]{2}(-[A-Z]{2})?$/;

const REGION_RE = /^[a-z]{2}-[A-Z]{2}$/;
const SITE_REGION = SITE_DEFAULT_LOCALE.replace(/^[a-z]{2}-/, '');

/** Languages written right to left (config §5 `dir` token). */
const RTL_LANGUAGES: ReadonlySet<string> = new Set(['ar', 'he', 'fa', 'ur']);

/** `raw` if it is a valid locale, else `fallback`. */
export function validLocale(raw: unknown, fallback: string): string {
  return typeof raw === 'string' && LOCALE_RE.test(raw) ? raw : fallback;
}

/** Writing direction for a locale that already passed `validLocale`. */
export function dirOf(locale: string): 'ltr' | 'rtl' {
  return RTL_LANGUAGES.has(locale.slice(0, 2)) ? 'rtl' : 'ltr';
}

/**
 * Language-region (`ll-CC`) for the steward tag. A bare language gets the region of the site
 * default; anything malformed becomes the fallback. Never returns text from outside `LOCALE_RE`.
 */
export function coarseLocale(raw: unknown, fallback: string = SITE_DEFAULT_LOCALE): string {
  const withRegion = (l: string): string => (REGION_RE.test(l) ? l : `${l}-${SITE_REGION}`);
  const ok = validLocale(raw, '');
  if (ok !== '') return withRegion(ok);
  return withRegion(validLocale(fallback, SITE_DEFAULT_LOCALE));
}
