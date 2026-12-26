// The visitor's chosen language in the profile (NEW-15): the need `language.read`, set only by the visitor's own pick,
// never from the browser's language. derive() turns it into the page's `lang` and the copy table; the preset tag carries
// it as `<ll-CC>` (steward/tag.ts). Pure.
import type { NeedsMap } from '../types';

const KEY = 'language.read';

/** The chosen language, or null when the visitor has not picked one (the site's own stands). */
export const localeOf = (needs: NeedsMap): string | null => needs[KEY]?.value ?? null;

/** The needs with the language set (a pick, `src: user`), or with it taken out when `locale` is null. */
export function withLocale(needs: NeedsMap, locale: string | null): NeedsMap {
  const rest = Object.fromEntries(Object.entries(needs).filter(([key]) => key !== KEY)) as NeedsMap;
  return locale === null ? rest : { ...rest, [KEY]: { value: locale, src: 'user' } };
}
