// Calendar-date helpers. Dates are ISO "YYYY-MM-DD" strings; arithmetic is done in UTC so it
// never shifts with the machine's time zone.
const DAY_MS = 86_400_000;

export function isIsoDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const ms = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(ms) && new Date(ms).toISOString().slice(0, 10) === value;
}

export function addDays(iso, days) {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** The calendar date "now" in the hotel's time zone, as YYYY-MM-DD. */
export function todayIn(timeZone, now) {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/** Every night of a stay, as dates: checkIn, checkIn+1, ... (nights entries). */
export function nightsOf(checkIn, nights) {
  return Array.from({ length: nights }, (_, i) => addDays(checkIn, i));
}
