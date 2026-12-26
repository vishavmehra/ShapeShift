// Numbers as the Concierge check sees them (prompts §3.4). PURE. A number in a model sentence is
// compared by value, so "₹4,500", "4500" and "4,500.00" are one number; a currency written in front
// of it is kept apart, so "$4,500" never passes for a price the site gave in rupees.
// ponytail: English number words and the currencies ₹ $ € £ only. Hindi number words and other
// currencies fall back to "no match", which shows the fallback sentence, never a wrong fact.

/** First code point of each digit block \p{Nd} covers that the site's glossary may use. */
const DIGIT_BASES = [0x30, 0x660, 0x6f0, 0x966, 0xff10] as const;

const CURRENCIES = [
  ['INR', /^(?:₹|rs\.?|inr)\s?/i],
  ['USD', /^(?:\$|usd)\s?/i],
  ['EUR', /^(?:€|eur)\s?/i],
  ['GBP', /^£\s?/],
] as const;

export interface ParsedNumber {
  /** The value as a string, `4500` for every spelling of 4,500; the text itself when it has no value. */
  readonly key: string;
  /** ISO code, or '' when the text names none. */
  readonly currency: string;
}

const asciiDigits = (text: string): string =>
  text.replace(/\p{Nd}/gu, (ch) => {
    const cp = ch.codePointAt(0) ?? 0;
    const base = DIGIT_BASES.find((b) => cp >= b && cp < b + 10);
    return base === undefined ? ch : String(cp - base);
  });

/** A span the placeholder scanner found as a number (`findSpans` kind N). */
export function parseNumber(span: string): ParsedNumber {
  const hit = CURRENCIES.find(([, re]) => re.test(span));
  const body = asciiDigits(hit === undefined ? span : span.replace(hit[1], '')).replace(/\s?%$/, '');
  // "1.234.567" is thousands; "1,234.5" is thousands then a decimal point.
  const flat = (body.split('.').length > 2 ? body.replaceAll('.', '') : body).replaceAll(',', '');
  const value = Number.parseFloat(flat);
  return { key: Number.isNaN(value) ? body : String(value), currency: hit?.[0] ?? '' };
}

const SMALL: Readonly<Record<string, number>> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
  eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70,
  eighty: 80, ninety: 90,
};
const BIG: Readonly<Record<string, number>> = { hundred: 100, thousand: 1_000, million: 1_000_000 };

// A group is one number as English writes it, not any run of number words: "twenty one" is 21, "two
// thousand five hundred and ten" is 2510, but "two and two" and "two three" are two numbers each.
const SEP = '[\\s-]+';
const ONES = 'one|two|three|four|five|six|seven|eight|nine';
const TEENS = 'ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen';
const TENS = 'twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety';
const SCALE = 'hundred|thousand|million';
/** Below a hundred. */
const UNDER = `(?:(?:${TENS})(?:${SEP}(?:${ONES}))?|${TEENS}|${ONES}|zero)`;
/** "one" alone is a pronoun ("which one"), so it starts a group only when a scale follows ("one hundred"). */
const HEAD = `(?:one(?=${SEP}(?:${SCALE}))|(?:${TENS})(?:${SEP}(?:${ONES}))?|${TEENS}|two|three|four|five|six|seven|eight|nine|zero)`;
const SCALES = `(?:${SEP}(?:${SCALE}))`;
/** After a scale word the number may go on: "... five hundred and ten". */
const MORE = `(?:(?:${SEP}(?:and${SEP})?${UNDER}${SCALES}+)*(?:${SEP}(?:and${SEP})?${UNDER})?)`;
const GROUP = new RegExp(`\\b(?:${HEAD}(?:${SCALES}+${MORE})?|(?:${SCALE})(?:${SCALES})*${MORE})\\b`, 'giu');

function groupValue(words: readonly string[]): number {
  let total = 0;
  let part = 0;
  for (const w of words) {
    const small = SMALL[w];
    if (small !== undefined) part += small;
    else if (w === 'hundred') part = (part || 1) * 100;
    else {
      total += (part || 1) * (BIG[w] ?? 1);
      part = 0;
    }
  }
  return total + part;
}

/** Values of the numbers written as English words ("two", "twenty-five", "one hundred and ten"), as keys. */
export function numberWords(text: string): string[] {
  return Array.from(text.matchAll(GROUP), (m) =>
    String(groupValue(m[0].toLowerCase().split(/[\s-]+/u).filter((w) => w !== 'and'))),
  );
}
