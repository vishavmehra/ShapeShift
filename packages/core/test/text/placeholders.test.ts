/** PR-17: placeholder tokeniser round-trip (positive and negative). */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  distinctTokenIds,
  findSpans,
  hasStrayBrackets,
  protectSpans,
  restoreSpans,
  spansOutsideTokens,
  tokensOf,
} from '../../src/text/placeholders';
import { glossary } from './glossary';

const noBrackets = fc.string({ unit: 'binary' }).filter((s) => !/[⟦⟧]/u.test(s));

// Strings built from protected spans and filler, so the property is not vacuous.
const piece = fc.oneof(
  fc.constantFrom('Book', 'your', 'stay', 'for', 'Total:', 'until', ' ', ', ', '. '),
  fc.constantFrom('₹1,299.50', '12', '48 hours', '15%', 'Rs. 500', '$12.50', '१२३'),
  fc.constantFrom('2027-01-04', '4 Jan 2027', 'Jan 4, 2027', '10:30 am', '14:05', '04/01/2027'),
  fc.constantFrom('Garden room', 'Harbour suite', 'Non-refundable', 'वापसी योग्य नहीं'),
);
const spanny = fc.array(piece, { maxLength: 12 }).map((p) => p.join(''));

describe('protectSpans / restoreSpans (PR-17)', () => {
  it('round-trips any bracket-free string', () => {
    fc.assert(
      fc.property(fc.oneof(noBrackets, spanny), (s) => {
        const p = protectSpans(s, glossary);
        return p !== null && restoreSpans(p) === s;
      }),
      { numRuns: 1000 },
    );
  });

  it('leaves no protected span outside the tokens', () => {
    fc.assert(
      fc.property(spanny, (s) => {
        const p = protectSpans(s, glossary);
        return p !== null && spansOutsideTokens(p.text, glossary).length === 0;
      }),
      { numRuns: 500 },
    );
  });

  it('numbers tokens per kind from 1, in order, and one token per span', () => {
    const p = protectSpans('Garden room, 2 nights, ₹1,200, check in 14:00, 4 Jan 2027. Non-refundable.', glossary);
    expect(p?.text).toBe('⟦P1⟧, ⟦N1⟧ nights, ⟦N2⟧, check in ⟦D1⟧, ⟦D2⟧. ⟦T1⟧.');
    expect(distinctTokenIds(p?.text ?? '')).toEqual(['P1', 'N1', 'N2', 'D1', 'D2', 'T1']);
  });

  it('takes a locked term whole even though it contains a number', () => {
    const t = 'Free cancellation until 48 hours before arrival';
    expect(protectSpans(t, glossary)?.text).toBe('⟦T1⟧');
  });

  it('protects Hindi digits and Hindi locked terms', () => {
    expect(protectSpans('कुल १२०० रुपये', glossary)?.text).toBe('कुल ⟦N1⟧ रुपये');
    expect(protectSpans('वापसी योग्य नहीं', glossary)?.text).toBe('⟦T1⟧');
  });

  it('does not treat plain words as dates (may, march)', () => {
    expect(findSpans('You may march to the desk', glossary)).toEqual([]);
  });

  // ---- negative: the tokeniser must refuse or break loudly ---------------------------------
  it('refuses input that already holds a bracket', () => {
    fc.assert(
      fc.property(noBrackets, fc.constantFrom('⟦', '⟧', '⟦N1⟧'), (s, b) => protectSpans(s + b, glossary) === null),
    );
  });

  it('a tampered token no longer restores the original', () => {
    const original = 'Garden room costs ₹500 on 4 Jan 2027';
    const p = protectSpans(original, glossary);
    expect(p).not.toBeNull();
    if (p === null) return;
    expect(restoreSpans(p)).toBe(original);
    expect(restoreSpans({ ...p, text: p.text.replace('⟦N1⟧', '⟦N9⟧') })).not.toBe(original);
    expect(restoreSpans({ ...p, text: p.text.replace('⟦D1⟧', '') })).not.toBe(original);
  });

  it('detects stray brackets and lists tokens in order', () => {
    expect(hasStrayBrackets('a ⟦N1⟧ b')).toBe(false);
    expect(hasStrayBrackets('a ⟦N1 b')).toBe(true);
    expect(hasStrayBrackets('a N1⟧')).toBe(true);
    expect(tokensOf('⟦T2⟧ x ⟦N1⟧ ⟦T2⟧')).toEqual(['⟦T2⟧', '⟦N1⟧', '⟦T2⟧']);
  });
});
