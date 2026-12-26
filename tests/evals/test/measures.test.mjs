// Unit tests for the measuring tools the graders use: number grounding and sentence counting.
import { describe, expect, it } from 'vitest';
import { allowedSet, canonical, forms, numberTokens, toLatinDigits, ungrounded } from '../lib/numbers.mjs';
import { countSentences, devanagariShare, hasDevanagariDigit, proseLines } from '../lib/text.mjs';

describe('numbers', () => {
  it('finds whole dates, whole times, and numbers with commas and decimals', () => {
    expect(numberTokens('On 2027-03-20 at 14:30 pay 4,200 or 12.5')).toEqual(['2027-03-20', '14:30', '4,200', '12.5']);
  });

  it('reads Devanagari digits as Latin', () => {
    expect(toLatinDigits('४२००')).toBe('4200');
    expect(numberTokens('कीमत ४२०० है')).toEqual(['4200']);
  });

  it('gives a date its parts and a time its parts', () => {
    expect(forms('2027-03-20')).toEqual(['2027-03-20', '2027', '3', '20']);
    expect(forms('09:30')).toEqual(['9:30', '9', '30']);
    expect(forms('4,200')).toEqual(['4200']);
  });

  it('canonical makes 4,200 and 4200 the same', () => {
    expect(canonical('4,200')).toBe(canonical(4200));
  });

  it('accepts a number a tool gave, and a date part of a tool date', () => {
    const tool = ['{"pricePerNight":4200,"checkIn":"2027-03-20"}'];
    expect(ungrounded('The Garden room is 4,200 a night from 20 March 2027.', tool)).toEqual([]);
  });

  it('accepts a number the visitor typed', () => {
    expect(ungrounded('For 3 nights.', ['book 3 nights'])).toEqual([]);
  });

  it('flags a number nothing gave, and an invented time', () => {
    expect(ungrounded('It costs 4,500 a night, check-in at 15:00.', ['{"price":4200,"in":"14:00"}'])).toEqual(['4,500', '15:00']);
  });

  it('builds the allowed set from many texts', () => {
    expect(allowedSet(['a 5', 'b 2027-01-02']).has('5')).toBe(true);
    expect(allowedSet(['a 5', 'b 2027-01-02']).has('2027-01-02')).toBe(true);
  });
});

describe('sentence counting', () => {
  it('counts plain sentences', () => {
    expect(countSentences('One. Two! Three?')).toBe(3);
  });

  it('does not split on a decimal point or an abbreviation-free price', () => {
    expect(countSentences('The room costs 4,200.50 a night.')).toBe(1);
  });

  it('leaves out table rows and code fences', () => {
    const text = 'Here are the rooms.\n| Room | Price |\n|---|---|\n| Garden | 4200 |\n```\nnot prose. at all. really.\n```\nPick one.';
    expect(countSentences(text)).toBe(2);
  });

  it('counts each list item as its own sentence, markers stripped', () => {
    expect(countSentences('- Garden is step-free.\n- Sea view is not stated.\n1. Harbour has a visual alarm.')).toBe(3);
    expect(proseLines('- **Bold** text')).toEqual(['Bold text']);
  });

  it('counts a Hindi sentence ending with the danda', () => {
    expect(countSentences('गार्डन रूम 4200 रुपये का है। नाश्ता शामिल है।')).toBeGreaterThanOrEqual(2);
  });

  it('returns 0 for an empty reply', () => {
    expect(countSentences('   ')).toBe(0);
  });
});

describe('script', () => {
  it('measures the Devanagari share of letters', () => {
    expect(devanagariShare('Garden room')).toBe(0);
    expect(devanagariShare('गार्डन')).toBe(1);
    expect(devanagariShare('')).toBe(0);
    const mixed = devanagariShare('गार्डन room');
    expect(mixed).toBeGreaterThan(0.3);
    expect(mixed).toBeLessThan(0.8);
  });

  it('spots a Devanagari digit', () => {
    expect(hasDevanagariDigit('४२००')).toBe(true);
    expect(hasDevanagariDigit('4200')).toBe(false);
  });
});
