// F-04: a key missing from the locale table shows the English copy and is counted once, with no content in
// the note; a key missing from both tables still fails closed.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { resolveCopy } from '../../src/text/resolve';
import { withEnglishFallback } from '../../src/text/fallback';
import type { CopyEntry, CopyKey, CopyTable } from '../../src/types';
import { glossary } from './glossary';

const key = (k: string): CopyKey => k as CopyKey;
const KEYS = ['a.title', 'b.label', 'c.hint', 'd.note', 'e.more', 'f.done'] as const;
const table = (locale: string, pairs: readonly (readonly [string, string])[]): CopyTable => ({
  meta: { locale, version: 1 },
  entries: new Map(pairs.map(([k, text]) => [key(k), { text } as CopyEntry] as const)),
});
const english = table('en-IN', KEYS.map((k) => [k, `English ${k}`] as const));
const say = (t: CopyTable, k: string): string | undefined => {
  const r = resolveCopy(t, key(k), { locale: 'hi-IN', glossary, values: {} });
  return r.ok ? r.value.text : undefined;
};

describe('F-04: English fallback', () => {
  it('property: every English key resolves, the locale wins where it has a key, and the count is the keys it lacks', () => {
    fc.assert(
      fc.property(fc.subarray([...KEYS]), (kept) => {
        const hindi = table('hi-IN', kept.map((k) => [k, `Hindi ${k}`] as const));
        const seen: number[] = [];
        const out = withEnglishFallback(english, hindi, (n) => seen.push(n));
        expect(out.missing).toBe(KEYS.length - kept.length);
        expect(seen).toEqual(out.missing > 0 ? [out.missing] : []); // one note, only when something fell back
        for (const k of KEYS) expect(say(out.table, k)).toBe(kept.includes(k) ? `Hindi ${k}` : `English ${k}`);
        expect(out.table.meta.locale).toBe('hi-IN');
      }),
    );
  });

  it('the note carries a count and nothing else: no key, no word', () => {
    const calls: unknown[][] = [];
    withEnglishFallback(english, table('hi-IN', [['a.title', 'Hindi a']]), (...args) => calls.push(args));
    expect(calls).toEqual([[5]]);
  });

  it('keeps a key only the locale has, and still fails closed for a key in neither table', () => {
    const out = withEnglishFallback(english, table('hi-IN', [['a.title', 'Hindi a'], ['z.extra', 'Hindi z']]));
    expect(say(out.table, 'z.extra')).toBe('Hindi z');
    expect(say(out.table, 'no.such.key')).toBeUndefined();
  });

  it('is silent for a complete locale', () => {
    let called = false;
    const full = table('hi-IN', KEYS.map((k) => [k, `Hindi ${k}`] as const));
    expect(withEnglishFallback(english, full, () => (called = true)).missing).toBe(0);
    expect(called).toBe(false);
  });
});
