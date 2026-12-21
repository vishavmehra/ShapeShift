// Re-insertion of values into a template (technical-doc §5.6 step 4): numbers and money through
// Intl.NumberFormat, dates and times through Intl.DateTimeFormat for the locale, names and locked
// terms from the glossary only. A locked term is never taken from data or from a model.
import type { Glossary, GlossaryLang, PlaceholderKind, TermId } from '../types';
import { sanitiseName } from './sanitise';

export type ParamValue =
  | number
  | string
  | { readonly money: number; readonly currency: string }
  | { readonly date: string }
  | { readonly dateTime: string; readonly timeZone?: string }
  | { readonly time: string };

export const glossaryLang = (locale: string): GlossaryLang =>
  locale.toLowerCase().startsWith('hi') ? 'hi' : 'en';

const num = (v: number): boolean => Number.isFinite(v);

/** `null` means the value does not fit the token kind; the caller reports the param name. */
export function formatValue(
  kind: PlaceholderKind,
  value: ParamValue | undefined,
  locale: string,
  glossary: Glossary,
): string | null {
  try {
    const lang = glossaryLang(locale);
    if (kind === 'N') {
      if (typeof value === 'number' && num(value)) return new Intl.NumberFormat(locale).format(value);
      if (typeof value === 'object' && 'money' in value && num(value.money)) {
        return new Intl.NumberFormat(locale, { style: 'currency', currency: value.currency }).format(value.money);
      }
      return null;
    }
    if (kind === 'D') {
      if (typeof value !== 'object') return null;
      if ('date' in value) {
        const d = new Date(`${value.date}T00:00:00Z`);
        return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(d);
      }
      if ('dateTime' in value) {
        const opts: Intl.DateTimeFormatOptions = { dateStyle: 'medium', timeStyle: 'short' };
        if (value.timeZone !== undefined) opts.timeZone = value.timeZone;
        return new Intl.DateTimeFormat(locale, opts).format(new Date(value.dateTime));
      }
      if ('time' in value) {
        const d = new Date(`1970-01-01T${value.time}:00Z`);
        return new Intl.DateTimeFormat(locale, { timeStyle: 'short', timeZone: 'UTC' }).format(d);
      }
      return null;
    }
    if (typeof value !== 'string') return null;
    // Names fall back to the string given (a room name from data, a peer's name), sanitised; locked terms never do.
    if (kind === 'P') return glossary.names[value]?.[lang] ?? (sanitiseName(value) || null);
    return glossary.locked[value as TermId]?.[lang] ?? null;
  } catch {
    return null; // Intl throws RangeError on a bad currency code or an invalid date
  }
}
