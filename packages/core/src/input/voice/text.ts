// Pure text helpers for the voice matcher (technical-doc §5.7, models §10B): turn a transcript or a
// label into tokens, and score two token lists by word overlap and by sound. No model, no network.
// The phonetic key is a small Metaphone-style one written here, NOT Double Metaphone: the docs name
// Double Metaphone, but no package for it is approved (R8) and the full algorithm is long. It only
// has to make "gardin" and "garden" meet; sound alone can never act or ask (VOICE_ASK_MIN rule).

/** Lowercase words and numbers, accents and punctuation gone. An apostrophe is dropped, not a break: "don't" is "dont". */
export function tokens(raw: string): string[] {
  const plain = raw
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/['\u2019]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ');
  return plain.split(' ').filter((t) => t !== '');
}

// One pass of ordered rewrites on the lowercase letters of a word. Capitals are sounds made of two
// letters (S sh, X ch, 0 th) so the later steps cannot take them for vowels.
const REWRITES: ReadonlyArray<readonly [RegExp, string]> = [
  [/^(kn|gn|pn)/, 'n'], [/^wr/, 'r'], [/^ps/, 's'], [/^x/, 's'], [/^wh/, 'w'],
  [/ph/g, 'f'], [/tch/g, 'X'], [/sch/g, 'sk'], [/sh/g, 'S'], [/ch/g, 'X'], [/th/g, '0'], [/ck/g, 'k'],
  [/gh/g, ''], [/c(?=[eiy])/g, 's'], [/[cq]/g, 'k'], [/x/g, 'ks'], [/z/g, 's'], [/v/g, 'f'],
  [/[wy](?![aeiou])/g, ''], // w and y count only before a vowel
  [/(.)\1+/g, '$1'], // doubled letters
];

/** A short sound key: first letter kept, other vowels and h dropped. Words in other scripts are their own key. */
export function soundOf(token: string): string {
  const word = token.replace(/[^a-z]/g, '');
  if (word === '' || word !== token) return token;
  let s = word;
  for (const [pattern, to] of REWRITES) s = s.replace(pattern, to);
  const first = s.slice(0, 1);
  return first + s.slice(1).replace(/[aeiouh]/g, '');
}

/** Dice overlap of two sets: 1 for the same words, 0 for none, and extra words on either side lower it. */
export function dice(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const t of a) if (b.has(t)) shared += 1;
  return (2 * shared) / (a.size + b.size);
}

/**
 * Word overlap weighted `tokenWeight`, sound overlap the rest (technical-doc §5.7). Both sides are
 * already reduced to their content words by the caller. 1 only when the words are the same.
 */
export function similarity(utterance: readonly string[], label: readonly string[], tokenWeight: number): number {
  const byWord = dice(new Set(utterance), new Set(label));
  const bySound = dice(new Set(utterance.map(soundOf)), new Set(label.map(soundOf)));
  return tokenWeight * byWord + (1 - tokenWeight) * bySound;
}

/** The same token list, equal word for word. */
export const sameTokens = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((t, i) => t === b[i]);
