/**
 * Pure date logic for ss-date (no DOM, so it is unit-tested in Node: test/catalog/ss-date.test.ts).
 * Dates are calendar dates, never instants: no time zone, no Date.now() except the caller's
 * fallback year. ISO strings (YYYY-MM-DD) of valid dates compare correctly as plain strings.
 */
export interface DateParts {
  readonly day: string;
  readonly month: string;
  readonly year: string;
}

/**
 * What is wrong with the three selects, as a code. The flow maps a code to a copy key
 * (for example `error.date.before`); the catalog never owns an error sentence.
 */
export type DateProblem = 'empty' | 'incomplete' | 'impossible' | 'before-min' | 'after-max';

const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;
const EMPTY: DateParts = { day: '', month: '', year: '' };

/** True when day/month/year name a real calendar day (leap years included). */
export function isRealDate(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  const probe = new Date(0);
  probe.setUTCFullYear(year, month - 1, day); // setUTCFullYear keeps years 0 to 99 as written
  return probe.getUTCFullYear() === year && probe.getUTCMonth() === month - 1 && probe.getUTCDate() === day;
}

/** Splits a valid ISO date into select values ("3", "14" unpadded); anything else is all empty. */
export function partsFromIso(iso: string | null): DateParts {
  const match = iso === null ? null : ISO.exec(iso);
  if (match === null) return EMPTY;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  return isRealDate(year, month, day)
    ? { day: String(day), month: String(month), year: String(year) }
    : EMPTY;
}

/** The ISO date for the three values, or null unless all are filled and the day exists. */
export function isoFromParts(parts: DateParts): string | null {
  const [year, month, day] = [Number(parts.year), Number(parts.month), Number(parts.day)];
  if (parts.year === '' || parts.month === '' || parts.day === '') return null;
  if (!isRealDate(year, month, day)) return null;
  return `${parts.year.padStart(4, '0')}-${parts.month.padStart(2, '0')}-${parts.day.padStart(2, '0')}`;
}

/** An attribute value that is a real ISO date, else null (bad bounds are ignored, not guessed). */
export function validIso(raw: string | null): string | null {
  const parts = partsFromIso(raw);
  return raw !== null && isoFromParts(parts) === raw ? raw : null;
}

export function dateProblem(
  parts: DateParts,
  min: string | null,
  max: string | null,
): DateProblem | null {
  const filled = [parts.day, parts.month, parts.year].filter((p) => p !== '').length;
  if (filled === 0) return 'empty';
  if (filled < 3) return 'incomplete';
  const iso = isoFromParts(parts);
  if (iso === null) return 'impossible';
  if (min !== null && iso < min) return 'before-min';
  if (max !== null && iso > max) return 'after-max';
  return null;
}

/**
 * Years offered by the year select: every year from the earliest to the latest of the
 * candidates. A candidate is an ISO date or a bare year ("2027"); the caller passes min, max,
 * the value, and the year now selected, so a person's choice is never dropped when a bound
 * changes (the problem code reports it instead). With no candidate, only `fallback` (the
 * caller passes the current year); callers that want a useful list pass both bounds.
 */
export function yearOptions(candidates: readonly (string | null)[], fallback: number): number[] {
  const known = candidates
    .filter((c): c is string => c !== null && /^\d{4}/.test(c))
    .map((c) => Number(c.slice(0, 4)));
  const years = known.length === 0 ? [fallback] : known;
  const [first, last] = [Math.min(...years), Math.max(...years)];
  return Array.from({ length: last - first + 1 }, (_, i) => first + i);
}

/**
 * The years a window of `days` calendar days from `now` touches, as the two bare-year candidates
 * yearOptions reads: the year of today and the year of today + days. It is the list for a date
 * field with no bound, so a booking for next January can be chosen. Calendar days from the
 * caller's local date, never a fixed number of hours (a clock change must not move the year).
 */
export function windowYears(now: Date, days: number): [string, string] {
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days);
  return [String(now.getFullYear()), String(end.getFullYear())];
}
