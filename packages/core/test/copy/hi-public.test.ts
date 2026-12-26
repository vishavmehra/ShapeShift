/**
 * Hindi public-page tables (`sites/<site>/copy/public.hi.json`, roadmap P0 #19).
 * `public.en.json` has no meta and no params: it is the English source for the generated pages
 * (conformance, accessibility statement, privacy, licences), filled by token id. So each Hindi file
 * must carry the same keys and the same token multiset, and say `pending` until a fluent reviewer
 * signs it off. The pages report measurements and claim nothing, so the "not claimed" meaning is
 * checked on the lines that carry it.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { hasStrayBrackets, sameTokenMultiset } from '../../src/text/placeholders';

const readJson = (path: string): Record<string, { readonly text: string }> =>
  JSON.parse(readFileSync(new URL(`../../../../${path}`, import.meta.url), 'utf8')) as Record<
    string,
    { readonly text: string }
  >;
const rows = (file: Record<string, { readonly text: string }>): [string, string][] =>
  Object.entries(file)
    .filter(([key]) => key !== 'meta')
    .map(([key, entry]) => [key, entry.text]);

const SITES = ['hotel', 'taxi'] as const;
const DEVANAGARI = /\p{Script=Devanagari}/u;

/** Brand names, engine names and a bare number stay as written (docs.txt, hotel and taxi alike). */
const STAYS_LATIN = new Set([
  'lic.own.h',
  'lic.axe.h',
  'conf.engine.chromium',
  'conf.engine.firefox',
  'conf.engine.webkit',
  'conf.model.cell.zero',
  // A bare number with a percent sign.
  'conf.regress.percent',
  // The heading is the bare name on the taxi page; on the hotel page it became a sentence ("What SHAPESHIFT does") and is translated.
  'privacy.shapeshift.h',
  // Language names are written in their own language on both pages.
  'more.lang.en',
  'more.lang.hi',
]);

/** Lines whose meaning is "this is not claimed": the Hindi must keep the negation. */
const staysLatin = (key: string, text: string): boolean =>
  STAYS_LATIN.has(key) && (key !== 'privacy.shapeshift.h' || text === 'SHAPESHIFT');

const MUST_NEGATE = ['conf.lede', 'conf.limits.6', 'acc.lede', 'acc.aim.p', 'conf.wcag.limit'] as const;

describe.each(SITES)('Hindi public table: %s', (site) => {
  const en = readJson(`sites/${site}/copy/public.en.json`);
  const hiFile = readJson(`sites/${site}/copy/public.hi.json`);
  const hi = new Map(rows(hiFile));
  const pairs = rows(en).map(([key, text]) => [key, text, hi.get(key)] as const);

  // Not run through the copy-table schema: public.en.json is not either (keys such as conf.fault.F-01 have a hyphen).
  it('says the review is pending, with no review date', () => {
    expect(hiFile['meta']).toEqual({ locale: 'hi-IN', version: 1, reviewedBy: 'pending' });
  });

  it('has exactly the keys public.en.json has', () => {
    expect([...hi.keys()].sort()).toEqual(rows(en).map(([key]) => key).sort());
  });

  it('keeps the placeholder tokens of every line, and no stray brackets', () => {
    for (const [key, text, translated] of pairs) {
      expect(translated, key).toBeDefined();
      expect(sameTokenMultiset(text, translated ?? ''), key).toBe(true);
      expect(hasStrayBrackets(translated ?? ''), key).toBe(false);
    }
  });

  it('is Hindi on every line except the stated brand and engine names', () => {
    const latinOnly = pairs.filter(([, , t]) => !DEVANAGARI.test(t ?? '')).map(([key, text]) => [key, text] as const);
    expect(latinOnly.every(([key, text]) => staysLatin(key, text))).toBe(true);
    for (const [key, text, translated] of pairs) {
      if (staysLatin(key, text)) expect(translated, key).toBe(text);
      else expect(translated, key).not.toBe(text);
    }
  });

  it('keeps the negation on the lines that say a standard is not claimed', () => {
    for (const key of MUST_NEGATE.filter((k) => k in en)) expect(hi.get(key), key).toContain("नहीं");
  });
});


describe('Hindi public tables: hotel and taxi agree where the English is identical', () => {
  const hotelEn = readJson('sites/hotel/copy/public.en.json');
  const taxiEn = readJson('sites/taxi/copy/public.en.json');
  const hotelHi = new Map(rows(readJson('sites/hotel/copy/public.hi.json')));
  const taxiHi = new Map(rows(readJson('sites/taxi/copy/public.hi.json')));

  it('translates a shared English line the same way on both sites', () => {
    for (const [key, text] of rows(taxiEn)) {
      const hotelText = hotelEn[key]?.text;
      if (hotelText === text) expect(taxiHi.get(key), key).toBe(hotelHi.get(key));
    }
  });
});
