// Copy lookup and formatting shared by the page generator (Node) and the pages (browser).
// Copy tables follow docs/content.md §3.1: { "key": { "text": "... ⟦N1⟧ ..." } }.
/**
 * @param table     the active locale's copy table
 * @param fallback  the English table: a key the active table lacks reads from it and is reported once (technical-doc 3.4,
 *                  flow F-04). The warning names the key and never its text. Without a fallback a missing key throws, as before.
 */
export function makeCopy(table, { fallback = null, warn = (key) => console.warn(`Copy key missing, English used: ${key}`) } = {}) {
  const reported = new Set();
  const usable = (e) => e && typeof e.text === "string";
  const entry = (key) => {
    if (usable(table[key])) return table[key].text;
    if (fallback && usable(fallback[key])) {
      if (!reported.has(key)) warn(key);
      reported.add(key);
      return fallback[key].text;
    }
    throw new Error(`Missing copy key: ${key}`);
  };
  const has = (key) => key in table || (fallback !== null && key in fallback);
  const fill = (text, params = {}, key = "") =>
    text.replace(/⟦([A-Z]\d+)⟧/g, (_, name) => {
      if (!(name in params)) throw new Error(`Missing param ${name} for copy key ${key}`);
      return String(params[name]);
    });
  /** Look up a key and fill its placeholders. */
  const t = (key, params) => fill(entry(key), params, key);
  /** Like t, but uses "<key>.one" when n is 1 and that variant exists. */
  const tn = (key, n, params) => t(n === 1 && has(`${key}.one`) ? `${key}.one` : key, params);
  return { t, tn, has };
}

/** content.md 11G, D-159: a bare language such as "en" gets the region IN, so grouping and day-month order do not depend on how the data names the locale. */
export const withRegion = (locale) => (/^[a-z]{2,3}$/i.test(locale) ? `${locale}-IN` : locale);

export function makeFormat({ locale, currency, timeZone }) {
  const tag = withRegion(locale);
  // Whole rupees; an amount that really has paise keeps two decimals and is never rounded to look whole (D-159).
  const whole = new Intl.NumberFormat(tag, { style: "currency", currency, minimumFractionDigits: 0, maximumFractionDigits: 0 });
  const paise = new Intl.NumberFormat(tag, { style: "currency", currency });
  const day = new Intl.DateTimeFormat(tag, { day: "numeric", month: "long", timeZone: "UTC" });
  const clock = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone });
  return {
    money: (n) => (Number.isInteger(n) ? whole : paise).format(n),
    /** "14 March" from "2027-03-14": no year (content.md 11G). */
    date: (iso) => day.format(new Date(`${iso}T00:00:00Z`)),
    /** "14:32" 24-hour, in the service's time, from a Date or ISO date-time. */
    time: (when) => clock.format(new Date(when)),
  };
}
