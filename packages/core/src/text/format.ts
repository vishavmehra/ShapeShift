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

// content.md §11G (D-159): Indian grouping and day-month order. A bare language such as "en" has no
// region, so it would group 1,200,000 and write "March 14"; it gets the region of the product instead.
const DEFAULT_REGION = 'IN';
const withRegion = (locale: string, force = false): string => {
  const l = new Intl.Locale(locale);
  return force || l.region === undefined ? new Intl.Locale(locale, { region: DEFAULT_REGION }).toString() : l.toString();
};

/** A whole amount has no decimals (₹4,200); an amount with paise or cents keeps them (₹12,345.50), never rounded. */
function formatMoney(amount: number, currency: string, locale: string): string {
  const loc = withRegion(locale, currency === 'INR'); // rule 14: rupees always group the Indian way
  const base = { style: 'currency', currency } as const;
  const digits = Number.isInteger(amount) ? 0 : new Intl.NumberFormat(loc, base).resolvedOptions().maximumFractionDigits;
  return new Intl.NumberFormat(loc, { ...base, minimumFractionDigits: digits, maximumFractionDigits: digits }).format(amount);
}

const DAY = { day: 'numeric', month: 'long' } as const; // "14 March" (the year is not shown, content §11G)
const CLOCK = { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' } as const; // 24-hour: "14:00"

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
      if (typeof value === 'number' && num(value)) return new Intl.NumberFormat(withRegion(locale)).format(value);
      if (typeof value === 'object' && 'money' in value && num(value.money)) return formatMoney(value.money, value.currency, locale);
      return null;
    }
    if (kind === 'D') {
      if (typeof value !== 'object') return null;
      const loc = withRegion(locale);
      if ('date' in value) {
        const d = new Date(`${value.date}T00:00:00Z`);
        return new Intl.DateTimeFormat(loc, { ...DAY, timeZone: 'UTC' }).format(d);
      }
      if ('dateTime' in value) {
        const opts: Intl.DateTimeFormatOptions = { ...DAY, ...CLOCK };
        if (value.timeZone !== undefined) opts.timeZone = value.timeZone;
        return new Intl.DateTimeFormat(loc, opts).format(new Date(value.dateTime));
      }
      if ('time' in value) {
        const d = new Date(`1970-01-01T${value.time}:00Z`);
        return new Intl.DateTimeFormat(loc, { ...CLOCK, timeZone: 'UTC' }).format(d);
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
