// Calendar and clock helpers. Dates are "YYYY-MM-DD", times "HH:MM", both in the service's time
// zone. A pickup is compared with "now" as local clock time read as UTC: only the difference
// matters, and the zone (Asia/Kolkata) has no daylight saving, so the difference is exact.
const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;

export function isIsoDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const ms = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(ms) && new Date(ms).toISOString().slice(0, 10) === value;
}

export const isTime = (value) => typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);

export function addDays(iso, days) {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** The local calendar date and time "now" in the zone: { date: "YYYY-MM-DD", time: "HH:MM" }. */
export function localNow(timeZone, now) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).formatToParts(now).map((p) => [p.type, p.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}

/** A local date and time as a number of minutes on one shared scale, for differences. */
export const minutesOf = (date, time) => Date.parse(`${date}T${time}:00Z`) / MINUTE_MS;

/** The local date and time `minutes` after a local date and time. */
export function plusMinutes(date, time, minutes) {
  const iso = new Date((minutesOf(date, time) + minutes) * MINUTE_MS).toISOString();
  return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
}
