// Digit tokens in free text, for the grader "numbers must come from the tools" (docs/prompts.md 3.4, models.md 9).
// A number the model shows must be one the tools gave (or the visitor typed). Dates and times are kept whole,
// and their parts count too, so "20 March 2027" is grounded by a tool value of "2027-03-20".

const DEVANAGARI = '०१२३४५६७८९';
export const toLatinDigits = (s) => String(s).replace(/[०-९]/g, (d) => String(DEVANAGARI.indexOf(d)));

const TOKEN = /\d{4}-\d{2}-\d{2}|\d{1,2}:\d{2}|\d[\d,]*(?:\.\d+)?/g;

/** The raw digit tokens of a text: whole ISO dates, whole times, and numbers with optional commas and decimals. */
export function numberTokens(text) {
  return toLatinDigits(text).match(TOKEN) ?? [];
}

const plain = (token) => String(Number(token.replace(/,/g, '')));

/** The canonical forms of one token. The first is the token itself; the rest are its parts. */
export function forms(token) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(token)) {
    const [y, m, d] = token.split('-');
    return [token, plain(y), plain(m), plain(d)];
  }
  if (/^\d{1,2}:\d{2}$/.test(token)) {
    const [h, m] = token.split(':');
    return [token.replace(/^0/, ''), plain(h), plain(m)];
  }
  return [plain(token)];
}

/** Every form of every token in the given texts. */
export function allowedSet(texts) {
  const out = new Set();
  for (const text of texts) for (const token of numberTokens(text)) for (const f of forms(token)) out.add(f);
  return out;
}

/** Tokens of `answer` that no allowed text supports. Empty means every number is grounded. */
export function ungrounded(answer, allowedTexts) {
  const allowed = allowedSet(allowedTexts);
  return numberTokens(answer).filter((token) => !allowed.has(forms(token)[0]));
}

/** The canonical form of a number or a time given as data, for "must mention" checks. */
export function canonical(value) {
  return forms(toLatinDigits(String(value)))[0];
}
