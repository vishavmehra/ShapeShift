// Copy lookup and formatting shared by the page generator (Node) and the pages (browser).
// Copy tables follow docs/content.md §3.1: { "key": { "text": "... ⟦N1⟧ ..." } }.
export function makeCopy(table) {
  const entry = (key) => {
    const e = table[key];
    if (!e || typeof e.text !== "string") throw new Error(`Missing copy key: ${key}`);
    return e.text;
  };
  const fill = (text, params = {}, key = "") =>
    text.replace(/⟦([A-Z]\d+)⟧/g, (_, name) => {
      if (!(name in params)) throw new Error(`Missing param ${name} for copy key ${key}`);
      return String(params[name]);
    });
  /** Look up a key and fill its placeholders. */
  const t = (key, params) => fill(entry(key), params, key);
  /** Like t, but uses "<key>.one" when n is 1 and that variant exists. */
  const tn = (key, n, params) => t(n === 1 && `${key}.one` in table ? `${key}.one` : key, params);
  return { t, tn, has: (key) => key in table };
}

export function makeFormat({ locale, currency, timeZone }) {
  const money = new Intl.NumberFormat(locale, { style: "currency", currency, maximumFractionDigits: 0 });
  const day = new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  const clock = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone });
  return {
    money: (n) => money.format(n),
    /** "14 March 2027" from "2027-03-14". */
    date: (iso) => day.format(new Date(`${iso}T00:00:00Z`)),
    /** "14:32" in the service's time from a Date or ISO date-time. */
    time: (when) => clock.format(new Date(when)),
  };
}
