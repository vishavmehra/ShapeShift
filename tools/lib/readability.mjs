// Flesch reading ease for English copy (docs/content.md 11B). A guide, not a gate: a rough syllable count is good enough to tell 55 from 75.
// Placeholders (⟦N1⟧) stand in for a number or a name, so each counts as one short word.
export const stripPlaceholders = (text) => text.replace(/⟦[^⟧]*⟧/g, 'x');
export const wordsOf = (text) => text.match(/[A-Za-z][A-Za-z'’-]*|\d+/g) ?? [];
export const sentencesOf = (text) =>
  text
    .split(/[.!?]+(?:\s|$)|\n/)
    .map((s) => s.trim())
    .filter(Boolean);

/** Syllables in one word: vowel groups, minus a silent final e, at least 1. A number counts as one. */
export function syllables(word) {
  if (/\d/.test(word)) return 1;
  const w = word.toLowerCase().replace(/[^a-z]/g, '');
  if (w.length <= 3) return w === '' ? 0 : 1;
  const groups = w.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '').replace(/^y/, '').match(/[aeiouy]{1,2}/g);
  return Math.max(1, groups?.length ?? 1);
}

/** Flesch reading ease of `text`, or null when it has no words. Higher is easier: 60 is plain English, 70 is easy. */
export function flesch(text) {
  const words = wordsOf(text);
  if (words.length === 0) return null;
  const sentences = Math.max(1, sentencesOf(text).length);
  const syl = words.reduce((n, w) => n + syllables(w), 0);
  return 206.835 - 1.015 * (words.length / sentences) - 84.6 * (syl / words.length);
}

/** Words in the longest sentence of `text` (0 when empty). */
export const longestSentence = (text) => Math.max(0, ...sentencesOf(text).map((s) => wordsOf(s).length));
