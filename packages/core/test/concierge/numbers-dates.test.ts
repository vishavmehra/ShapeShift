import { describe, expect, it } from 'vitest';
import { parseWhen, whenMatches } from '../../src/concierge/dates';
import { numberWords, parseNumber } from '../../src/concierge/numbers';

describe('parseNumber', () => {
  it('reads every spelling of one value as one key', () => {
    for (const s of ['4500', '4,500', '4,500.00', '₹4,500', 'Rs. 4500', 'INR 4500']) expect(parseNumber(s).key).toBe('4500');
  });
  it('keeps the currency apart', () => {
    expect(parseNumber('₹4,500').currency).toBe('INR');
    expect(parseNumber('$4,500').currency).toBe('USD');
    expect(parseNumber('€4,500').currency).toBe('EUR');
    expect(parseNumber('£4,500').currency).toBe('GBP');
    expect(parseNumber('4,500').currency).toBe('');
  });
  it('reads Devanagari and other digit blocks, percent and decimals', () => {
    expect(parseNumber('४५००').key).toBe('4500');
    expect(parseNumber('٤٥٠٠').key).toBe('4500');
    expect(parseNumber('12.5%').key).toBe('12.5');
    expect(parseNumber('1.234.567').key).toBe('1234567');
  });
});

describe('numberWords', () => {
  it('finds English number words and their values', () => {
    expect(numberWords('It has two beds and twenty-five chairs.')).toEqual(['2', '25']);
    expect(numberWords('One hundred and ten rooms, a thousand guests')).toEqual(['110', '1000']);
    expect(numberWords('Thirty one nights')).toEqual(['31']);
  });
  it('leaves "one" alone when it is a pronoun, and does not read inside other words', () => {
    expect(numberWords('Which one is quiet? No one knows. The tenant left.')).toEqual([]);
  });
});

describe('dates', () => {
  it('parses the forms the placeholder scanner finds', () => {
    expect(parseWhen('2027-03-14')).toEqual({ y: 2027, m: 3, d: 14 });
    expect(parseWhen('2027-03-14T15:30:00Z')).toEqual({ y: 2027, m: 3, d: 14, t: 930 });
    expect(parseWhen('14/03/2027')).toEqual({ y: 2027, m: 3, d: 14 });
    expect(parseWhen('14 March')).toEqual({ m: 3, d: 14 });
    expect(parseWhen('March 14th, 2027')).toEqual({ y: 2027, m: 3, d: 14 });
    expect(parseWhen('3 pm')).toBeNull(); // no colon: the scanner calls it a number, not a time
    expect(parseWhen('3:00 pm')).toEqual({ t: 900 });
    expect(parseWhen('12:05 am')).toEqual({ t: 5 });
    expect(parseWhen('15:00')).toEqual({ t: 900 });
    expect(parseWhen('14 Smarch')).toBeNull();
  });
  it('matches by day and month, and by year or time only when the sentence gives one', () => {
    const data = { y: 2027, m: 3, d: 14 };
    expect(whenMatches({ m: 3, d: 14 }, data)).toBe(true);
    expect(whenMatches({ m: 3, d: 14, y: 2027 }, data)).toBe(true);
    expect(whenMatches({ m: 3, d: 14, y: 2026 }, data)).toBe(false);
    expect(whenMatches({ m: 3, d: 15 }, data)).toBe(false);
    expect(whenMatches({ m: 4, d: 14 }, data)).toBe(false);
    expect(whenMatches({ t: 900 }, { y: 2027, m: 3, d: 14, t: 900 })).toBe(true);
    expect(whenMatches({ t: 900 }, data)).toBe(false);
  });
});

describe('numberWords groups', () => {
  it('reads a number as English writes it, not any run of number words', () => {
    expect(numberWords('two and two')).toEqual(['2', '2']);
    expect(numberWords('two three five')).toEqual(['2', '3', '5']);
    expect(numberWords('Two thousand five hundred and ten rooms')).toEqual(['2510']);
    expect(numberWords('twenty one and twelve')).toEqual(['21', '12']);
    expect(numberWords('one hundred thousand')).toEqual(['100000']);
  });
});
