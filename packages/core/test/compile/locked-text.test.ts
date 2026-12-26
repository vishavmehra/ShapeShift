// F10 (B13): the hotel backend answers a locked term as its English wording (agents read that data), so a Hindi screen maps
// text that EXACTLY equals a term's English wording back to the term and shows the Hindi column (content.md 10A, I4). Exact
// only: text that is merely like a term is shown as written, and an English screen is unchanged.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { displayOf, linesOf, lockedTermOf } from '../../src/compile/render/values';
import type { DisplayEnv } from '../../src/compile/render/values';
import type { Glossary } from '../../src/types';

const glossary = {
  version: 1,
  names: { hotel: { en: 'Seabreeze', hi: 'सीब्रीज़' } },
  locked: {
    'T.nonRefundable': { en: 'Non-refundable', hi: 'वापसी योग्य नहीं' },
    'T.freeCancel48': { en: 'Free cancellation until 48 hours before arrival', hi: 'आगमन से 48 घंटे पहले तक मुफ़्त रद्दीकरण' },
    'T.breakfastIncluded': { en: 'Breakfast included', hi: 'नाश्ता शामिल' },
  },
} as unknown as Glossary;
const env = (locale: string): DisplayEnv => ({ locale, glossary, currencyOf: () => undefined, word: (k) => k });
const TERMS = Object.entries(glossary.locked);

describe('an English locked-term text is mapped back to its term', () => {
  it.each(TERMS)('%s: Hindi shows the Hindi column, English is unchanged', (_id, strings) => {
    expect(displayOf(strings.en, 'cancellationTerm', env('hi-IN'))).toBe(strings.hi);
    expect(displayOf(strings.en, 'cancellationTerm', env('en-IN'))).toBe(strings.en);
  });

  it('a term id still works as before, and the same goes for a list of lines (breakfast, room details)', () => {
    expect(displayOf('T.nonRefundable', 'cancellationTerm', env('hi-IN'))).toBe('वापसी योग्य नहीं');
    expect(linesOf(['Breakfast included', 'Roll-in shower'], 'facts', env('hi-IN'))).toEqual(['नाश्ता शामिल', 'Roll-in shower']);
  });

  it('what the mapping returns is only ever the glossary column, never the text it was given (I4, property)', () => {
    fc.assert(
      fc.property(fc.constantFrom(...TERMS), (term) => {
        expect(displayOf(term[1].en, 'x', env('hi-IN'))).toBe(term[1].hi);
      }),
    );
  });
});

describe('only an exact match is mapped (negative)', () => {
  const words = (s: string): string[] => s.split(' ');
  const arbNearMiss = fc.constantFrom(...TERMS).chain(([, strings]) => {
    const w = words(strings.en);
    return fc.oneof(
      // one word replaced by another
      fc.tuple(fc.integer({ min: 0, max: w.length - 1 }), fc.constantFrom('free', 'late', 'x', 'refundable')).map(([i, word]) => w.map((x, j) => (j === i && x !== word ? word : x)).join(' ')),
      // one word dropped
      fc.integer({ min: 0, max: w.length - 1 }).map((i) => w.filter((_, j) => j !== i).join(' ')),
      // one word added
      fc.constantFrom('very', 'almost', 'not').map((word) => `${word} ${strings.en}`),
      // case, spacing or punctuation changed
      fc.constantFrom(strings.en.toLowerCase(), strings.en.toUpperCase(), ` ${strings.en}`, `${strings.en} `, `${strings.en}.`, strings.en.replace(' ', '  ')),
    );
  });

  it('an English text with one word changed is shown as written, in Hindi and in English (property)', () => {
    fc.assert(
      fc.property(arbNearMiss, (text) => {
        fc.pre(!TERMS.some(([, s]) => s.en === text));
        expect(lockedTermOf(glossary, text)).toBeUndefined();
        for (const locale of ['hi-IN', 'en-IN']) expect(displayOf(text, 'x', env(locale))).toBe(text);
      }),
      { numRuns: 300 },
    );
  });

  it('prototype keys and the Hindi wording itself are text, not terms', () => {
    for (const text of ['toString', '__proto__', 'constructor', 'वापसी योग्य नहीं']) expect(lockedTermOf(glossary, text), text).toBeUndefined();
  });
});
