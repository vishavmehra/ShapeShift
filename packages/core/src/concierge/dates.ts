// Dates and times as the Concierge check sees them (prompts §3.4). PURE. A date in a model sentence
// ("14 March", "14/03/2027", "3 pm") matches a date in the site's data ("2027-03-14", "15:00") by
// month and day, and by year or time of day only when the sentence gives one.
// ponytail: dd/mm/yyyy only (en-IN reading, never mm/dd), no time zones, no relative dates
// ("tomorrow", "next Friday"). Anything this does not understand is "no match", so the fallback
// sentence shows instead of a date nobody checked.
export interface When {
  readonly y?: number;
  readonly m?: number;
  readonly d?: number;
  /** Minutes after midnight. */
  readonly t?: number;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const monthOf = (name: string): number | undefined => {
  const i = MONTHS.indexOf(name.slice(0, 3).toLowerCase());
  return i < 0 ? undefined : i + 1;
};
const year = (raw: string): number => (raw.length === 2 ? 2000 + Number(raw) : Number(raw));
const clock = (h: string, min: string, ampm: string | undefined): number => {
  const hour = Number(h) % 12 + (ampm?.toLowerCase() === 'p' ? 12 : 0);
  return (ampm === undefined ? Number(h) : hour) * 60 + Number(min);
};

/** A span the placeholder scanner found as a date or time (`findSpans` kind D). `null`: not understood. */
export function parseWhen(raw: string): When | null {
  const s = raw.trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(s);
  if (m) {
    const date = { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) };
    return m[4] === undefined ? date : { ...date, t: clock(m[4], m[5] ?? '0', undefined) };
  }
  m = /^(\d{1,2})[/.](\d{1,2})[/.](\d{2,4})$/.exec(s);
  if (m) return { d: Number(m[1]), m: Number(m[2]), y: year(m[3] ?? '') };
  m = /^(\d{1,2}):(\d{2})(?:\s?([ap])\.?m\.?)?$/i.exec(s);
  if (m) return { t: clock(m[1] ?? '0', m[2] ?? '0', m[3]) };
  m = /^(\d{1,2})(?:st|nd|rd|th)?\s(?:of\s)?([a-z]+)(?:,?\s(\d{4}))?$/i.exec(s);
  if (m) return withMonth(m[2], Number(m[1]), m[3]);
  m = /^([a-z]+)\s(\d{1,2})(?:st|nd|rd|th)?(?:,?\s(\d{4}))?$/i.exec(s);
  if (m) return withMonth(m[1], Number(m[2]), m[3]);
  return null;
}

function withMonth(name: string | undefined, d: number, y: string | undefined): When | null {
  const month = name === undefined ? undefined : monthOf(name);
  if (month === undefined) return null;
  return y === undefined ? { m: month, d } : { m: month, d, y: Number(y) };
}

/** The sentence's date is in the data's: same day and month, and the same year or time when the sentence says one. */
export function whenMatches(said: When, data: When): boolean {
  return (
    (said.t === undefined || data.t === said.t) &&
    (said.m === undefined || (data.m === said.m && data.d === said.d)) &&
    (said.y === undefined || data.y === said.y)
  );
}
