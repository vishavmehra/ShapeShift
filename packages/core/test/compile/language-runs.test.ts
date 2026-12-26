// WCAG 3.1.2 (T-620, T-625): the pure half of the pass that marks English runs inside Hindi text. The DOM half (spans,
// options, the observer, focus, axe) is proven in a real page by tests/one-step/language-runs.pw.ts.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { isNonLatin, splitRuns } from '../../src/compile/render/language-runs';

const latin = (text: string): string[] => splitRuns(text).filter((r) => r.latin).map((r) => r.text);

describe('splitRuns', () => {
  it('finds a room name, a reference and a brand among Hindi words, and leaves digits, the rupee sign and punctuation outside', () => {
    expect(latin('Garden room चुनें')).toEqual(['Garden room']);
    expect(latin('बुकिंग SB-1234 पक्की हुई')).toEqual(['SB-1234']);
    expect(latin('SHAPESHIFT आपकी मदद करता है')).toEqual(['SHAPESHIFT']);
    expect(latin('कुल ₹4,500 (Roll-in shower)')).toEqual(['Roll-in shower']);
    expect(latin('Non-refundable, Breakfast included।')).toEqual(['Non-refundable', 'Breakfast included']);
  });

  it('finds nothing in Hindi, in digits, or in symbols alone (negative)', () => {
    for (const text of ['आपका ठहराव', '2027-03-14', '₹4,500', '१२ रातें', '', '   ']) expect(latin(text), text).toEqual([]);
  });

  it('never ends or starts a run on a space or a hyphen', () => {
    expect(latin(' - Garden room - ')).toEqual(['Garden room']);
  });

  it('joins back to exactly the text it was given, and a run holds only Latin letters, digits and joiners (property)', () => {
    const arbPiece = fc.oneof(
      fc.stringMatching(/^[A-Za-z][A-Za-z0-9 '.-]{0,12}$/),
      fc.constantFrom('चुनें', 'आपका', '₹', '4,500', ' ', '।', '(', ')', ',', '१२'),
    );
    fc.assert(
      fc.property(fc.array(arbPiece, { maxLength: 8 }), (pieces) => {
        const text = pieces.join('');
        const runs = splitRuns(text);
        expect(runs.map((r) => r.text).join('')).toBe(text);
        for (const r of runs.filter((x) => x.latin)) {
          expect(r.text).toMatch(/^[A-Za-z][A-Za-z0-9'’.\- ]*[A-Za-z0-9]$|^[A-Za-z]$/u);
          expect(r.text).not.toMatch(/\p{Script=Devanagari}/u);
        }
        for (const r of runs.filter((x) => !x.latin)) expect(r.text).not.toMatch(/[A-Za-z]/);
      }),
      { numRuns: 300 },
    );
  });
});

describe('isNonLatin', () => {
  it('is true for Hindi tags in any case and any region, false for English and for nothing', () => {
    for (const tag of ['hi', 'hi-IN', 'HI-in']) expect(isNonLatin(tag), tag).toBe(true);
    for (const tag of ['en', 'en-IN', 'fr', 'hinglish', '', null]) expect(isNonLatin(tag), String(tag)).toBe(false);
  });
});
