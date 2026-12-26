// Text measures for the rule-based graders: how many sentences, which script. No model, no network.

const SEGMENTER = new Intl.Segmenter('en', { granularity: 'sentence' });
const LETTER = /\p{L}/u;
const WORDY = /[\p{L}\p{N}]/u;

/** The prose of a reply: table rows and code fences dropped, list markers and emphasis marks stripped. */
export function proseLines(text) {
  let fenced = false;
  const out = [];
  for (const raw of String(text).split(/\r?\n/)) {
    if (/^\s*```/.test(raw)) {
      fenced = !fenced;
      continue;
    }
    if (fenced || /^\s*\|/.test(raw)) continue;
    const line = raw
      .replace(/^\s*(?:[-*\u2022]|\d+[.)])\s+/, '')
      .replace(/^\s*#+\s*/, '')
      .replace(/[*_`]/g, '')
      .trim();
    if (WORDY.test(line)) out.push(line);
  }
  return out;
}

/** Sentences as the product counts them (docs/prompts.md 3.4: Intl.Segmenter; each list item is its own). */
export function countSentences(text) {
  let n = 0;
  for (const line of proseLines(text)) {
    for (const { segment } of SEGMENTER.segment(line)) if (WORDY.test(segment)) n += 1;
  }
  return n;
}

/** Share of letters that are Devanagari, 0 to 1. Latin names inside a Hindi answer lower it a little. */
export function devanagariShare(text) {
  let letters = 0;
  let dev = 0;
  for (const ch of String(text)) {
    if (!LETTER.test(ch)) continue;
    letters += 1;
    if (/\p{Script=Devanagari}/u.test(ch)) dev += 1;
  }
  return letters === 0 ? 0 : dev / letters;
}

/** True when the text holds a Devanagari digit (the visitor-facing rule is Latin digits, docs/prompts.md 9E). */
export const hasDevanagariDigit = (text) => /[०-९]/.test(String(text));
