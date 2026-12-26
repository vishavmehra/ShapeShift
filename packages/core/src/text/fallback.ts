// F-04 (flow.md §8): a copy key missing from the visitor's locale table shows the English copy, and one note
// says how many keys fell back. The note is a count and never a key or a word (R6: a span has no content), and
// it is sent once per table, not once per screen. A key missing from BOTH tables still fails closed in
// `resolveCopy` ("unknown copy key"): a screen is never drawn with a hole in it.
import type { CopyEntry, CopyKey, CopyTable } from '../types';
import { missingKeys } from './tables';

/** The language part of a BCP-47 tag (`en` of `en-IN`), in lower case. */
export const primaryOf = (tag: string): string => (tag.split('-')[0] ?? '').toLowerCase();

export interface WithFallback {
  /** The locale's own entries over the English ones: every English key resolves. `meta` is the locale's. */
  readonly table: CopyTable;
  /** How many English keys the locale lacks (the count in the note; the keys are not kept). */
  readonly missing: number;
}

/**
 * The table to resolve with. `english` is the complete base table (content.md §3.3); a locale entry always wins
 * over the English one, and a key only the locale has is kept. `note` runs once when anything fell back.
 */
export function withEnglishFallback(english: CopyTable, locale: CopyTable, note?: (missing: number) => void): WithFallback {
  const missing = missingKeys(english, locale).length;
  // An English entry that stands in for a missing key says what language it is in (WCAG 3.1.2), unless it is the locale's own language.
  const sameLanguage = primaryOf(english.meta.locale) === primaryOf(locale.meta.locale);
  const entries = new Map<CopyKey, CopyEntry>(sameLanguage ? english.entries : [...english.entries].map(([key, entry]) => [key, { ...entry, lang: english.meta.locale }]));
  for (const [key, entry] of locale.entries) entries.set(key, entry);
  if (missing > 0) note?.(missing);
  return { table: { meta: locale.meta, entries }, missing };
}
