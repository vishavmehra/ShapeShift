// Placeholder tokens and protected spans (technical-doc §5.6, content.md §4). PURE: no DOM,
// no network (architecture.md §4.3). A protected span is anything a writer must never change:
// numbers and money (N), dates and times (D), glossary names (P), locked terms (T).
import type { Glossary, PlaceholderId, PlaceholderKind, PlaceholderToken } from '../types';

export const TOKEN_OPEN = '⟦';
export const TOKEN_CLOSE = '⟧';

/** A fresh global regex per call: a shared one would carry `lastIndex` between callers. */
const tokenRe = (): RegExp => /⟦([NDPT])([0-9]+)⟧/gu;

/** Tokens in order of appearance, repeats included. */
export function tokensOf(text: string): PlaceholderToken[] {
  return Array.from(text.matchAll(tokenRe()), (m) => m[0] as PlaceholderToken);
}

/** Token ids in order of first appearance. The i-th id is filled by `entry.params[i]`. */
export function distinctTokenIds(text: string): PlaceholderId[] {
  const seen = new Set<PlaceholderId>();
  for (const m of text.matchAll(tokenRe())) seen.add(`${m[1] as PlaceholderKind}${Number(m[2])}`);
  return [...seen];
}

export function tokenCounts(text: string): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  for (const t of tokensOf(text)) counts.set(t, (counts.get(t) ?? 0) + 1);
  return counts;
}

/** True when the two texts hold exactly the same tokens the same number of times. */
export function sameTokenMultiset(a: string, b: string): boolean {
  const ca = tokenCounts(a);
  const cb = tokenCounts(b);
  if (ca.size !== cb.size) return false;
  for (const [k, n] of ca) if (cb.get(k) !== n) return false;
  return true;
}

/** A bracket left over once every well-formed token is removed (for example `⟦N1` or `⟧`). */
export function hasStrayBrackets(text: string): boolean {
  const rest = text.replace(tokenRe(), '');
  return rest.includes(TOKEN_OPEN) || rest.includes(TOKEN_CLOSE);
}

const MONTH =
  '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
// The numeric forms do not end inside a digit run: "2026-12-312" is no date followed by a 2 (it reads as numbers, which the check then holds to
// the data). No lookbehind (older Safari cannot parse one): scanning left to right, a digit run is taken whole by NUMBER before a date could start inside it.
const DATE = [
  '[0-9]{4}-[0-9]{2}-[0-9]{2}(?:[T ][0-9]{2}:[0-9]{2}(?::[0-9]{2})?Z?)?(?![0-9])',
  '[0-9]{1,2}[/.][0-9]{1,2}[/.][0-9]{2,4}(?![0-9])',
  '[0-9]{1,2}:[0-9]{2}(?![0-9])(?:\\s?[ap]\\.?m\\.?)?',
  `\\b[0-9]{1,2}(?:st|nd|rd|th)?\\s(?:of\\s)?${MONTH}\\b(?:,?\\s[0-9]{4})?`,
  `\\b${MONTH}\\s[0-9]{1,2}(?:st|nd|rd|th)?\\b(?:,?\\s[0-9]{4})?`,
].join('|');
// \p{Nd} also covers Devanagari digits, so Hindi copy is protected too.
const NUMBER = '(?:[₹$€£]\\s?|(?:rs\\.?|inr|usd|eur)\\s?)?\\p{Nd}+(?:[,.]\\p{Nd}+)*(?:\\s?%)?';

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const alternation = (words: readonly string[]): string =>
  [...new Set(words.filter((w) => w.length > 0))]
    .sort((a, b) => b.length - a.length)
    .map(escapeRe)
    .join('|');

const cache = new WeakMap<Glossary, RegExp>();

/** Locked terms first, then names, dates, numbers: a locked term may contain digits. */
function spanRe(g: Glossary): RegExp {
  const hit = cache.get(g);
  if (hit) return hit;
  const locked = alternation(Object.values(g.locked).flatMap((s) => [s.en, s.hi]));
  const names = alternation(Object.values(g.names).flatMap((s) => [s.en, s.hi]));
  const parts = [
    locked && `(?<T>${locked})`,
    names && `(?<P>${names})`,
    `(?<D>${DATE})`,
    `(?<N>${NUMBER})`,
  ].filter((p): p is string => typeof p === 'string' && p.length > 0);
  const re = new RegExp(parts.join('|'), 'giu');
  cache.set(g, re);
  return re;
}

export interface RawSpan {
  readonly kind: PlaceholderKind;
  readonly text: string;
  readonly index: number;
}

/** Protected spans in `text`, left to right. `text` must not contain tokens. */
export function findSpans(text: string, glossary: Glossary): RawSpan[] {
  const out: RawSpan[] = [];
  for (const m of text.matchAll(spanRe(glossary))) { // matchAll clones the regex: `lastIndex` stays local
    const g = m.groups ?? {};
    const kind = (['T', 'P', 'D', 'N'] as const).find((k) => g[k] !== undefined);
    if (kind !== undefined) out.push({ kind, text: m[0], index: m.index ?? 0 });
  }
  return out;
}

/** Protected spans that sit outside tokens: what a writer must not have introduced. */
export function spansOutsideTokens(text: string, glossary: Glossary): string[] {
  return text
    .split(tokenRe())
    .filter((_, i) => i % 3 === 0) // split() with two capture groups interleaves them
    .flatMap((piece) => findSpans(piece, glossary).map((s) => s.text));
}

export interface ProtectedSpan {
  readonly token: PlaceholderToken;
  readonly original: string;
}
export interface Protected {
  readonly text: string;
  readonly spans: readonly ProtectedSpan[];
}

/** Replace every protected span by a token. `null` when the input already holds a bracket. */
export function protectSpans(text: string, glossary: Glossary): Protected | null {
  if (text.includes(TOKEN_OPEN) || text.includes(TOKEN_CLOSE)) return null;
  const next: Record<PlaceholderKind, number> = { N: 0, D: 0, P: 0, T: 0 };
  const spans: ProtectedSpan[] = [];
  let out = '';
  let at = 0;
  for (const s of findSpans(text, glossary)) {
    next[s.kind] += 1;
    const token = `${TOKEN_OPEN}${s.kind}${next[s.kind]}${TOKEN_CLOSE}` as PlaceholderToken;
    spans.push({ token, original: s.text });
    out += text.slice(at, s.index) + token;
    at = s.index + s.text.length;
  }
  return { text: out + text.slice(at), spans };
}

/** Inverse of `protectSpans`. */
export function restoreSpans(p: Protected): string {
  const by = new Map(p.spans.map((s) => [s.token as string, s.original]));
  return p.text.replace(tokenRe(), (t) => by.get(t) ?? t);
}

/** Replace each token by `fill(id)`; text between tokens is left as it is. */
export function mapTokens(text: string, fill: (id: PlaceholderId) => string): string {
  return text.replace(tokenRe(), (_t, kind: string, n: string) =>
    fill(`${kind as PlaceholderKind}${Number(n)}`),
  );
}
