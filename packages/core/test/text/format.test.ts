/**
 * D-159, content.md §11G and rule 14: money is whole rupees with Indian grouping (₹4,200), a date is
 * "14 March" with no year, a time is 24-hour (14:00). The same formats must stay inside the fidelity
 * check: every digit a formatted value holds is a protected span, so a model cannot change it.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { formatValue } from '../../src/text/format';
import type { ParamValue } from '../../src/text/format';
import { protectSpans } from '../../src/text/placeholders';
import { glossary } from './glossary';

const money = (amount: number, locale: string, currency = 'INR'): string | null =>
  formatValue('N', { money: amount, currency }, locale, glossary);
const when = (value: ParamValue, locale: string): string | null => formatValue('D', value, locale, glossary);

/** An independent oracle: the last three digits, then groups of two (1,20,000). */
const indian = (n: number): string => {
  const s = String(n);
  const head = s.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return s.length > 3 ? `${head},${s.slice(-3)}` : s;
};
const LOCALES = ['en', 'en-IN', 'hi', 'hi-IN', 'en-GB'] as const;
const pad = (n: number): string => String(n).padStart(2, '0');

describe('money (rule 14, §11G)', () => {
  it.each(LOCALES)('a whole amount has no decimals, grouped the Indian way (%s)', (locale) => {
    expect([4200, 600, 9000, 8400, 0].map((n) => money(n, locale))).toEqual(['₹4,200', '₹600', '₹9,000', '₹8,400', '₹0']);
    expect(money(120000, locale)).toBe('₹1,20,000');
  });

  it('property: any whole rupee amount is the symbol and the Indian grouping, nothing after', () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 999_999_999 }), fc.constantFrom(...LOCALES), (n, locale) => {
      expect(money(n, locale)).toBe(`₹${indian(n)}`);
    }));
  });

  it('an amount with paise keeps them, and is never rounded to look whole', () => {
    expect(money(12345.5, 'en-IN')).toBe('₹12,345.50');
    expect(money(0.5, 'en')).toBe('₹0.50');
    fc.assert(fc.property(fc.integer({ min: 1, max: 99_999_999 }).filter((p) => p % 100 !== 0), (paise) => {
      const out = money(paise / 100, 'en-IN') ?? '';
      expect(out).toMatch(/^₹[\d,]+\.\d{2}$/);
      expect(Number(out.replace(/[₹,]/g, ''))).toBeCloseTo(paise / 100, 2);
    }));
  });

  it('a plain number takes no currency, and other currencies keep the locale they were asked in', () => {
    expect(formatValue('N', 2, 'en', glossary)).toBe('2');
    expect(formatValue('N', 120000, 'en-IN', glossary)).toBe('1,20,000');
    expect(money(1200, 'en-US', 'USD')).toBe('$1,200');
  });

  it('a value that does not fit gives null, never a half-built string', () => {
    expect(money(Number.NaN, 'en')).toBeNull();
    expect(money(Number.POSITIVE_INFINITY, 'en')).toBeNull();
    expect(money(5, 'en', 'not a code')).toBeNull();
    expect(money(5, 'not a locale!')).toBeNull();
  });
});

describe('dates (§11G)', () => {
  it.each([['en', '14 March'], ['en-IN', '14 March'], ['hi', '14 मार्च'], ['hi-IN', '14 मार्च']])('day and month, no year (%s)', (locale, expected) => {
    expect(when({ date: '2027-03-14' }, locale)).toBe(expected);
  });

  it('property: every real day reads "day month" with no year, whatever the machine zone', () => {
    const day = fc.date({ min: new Date('2026-01-01T00:00:00Z'), max: new Date('2030-12-31T00:00:00Z'), noInvalidDate: true });
    fc.assert(fc.property(day, (d) => {
      const iso = d.toISOString().slice(0, 10);
      const out = when({ date: iso }, 'en') ?? '';
      expect(out).toMatch(/^\d{1,2} [A-Za-z]+$/);
      expect(Number(out.split(' ')[0])).toBe(Number(iso.slice(8)));
    }));
  });

  it('a date that is not a date gives null', () => {
    expect(when({ date: '2027-13-45' }, 'en')).toBeNull();
    expect(when({ date: 'soon' }, 'en')).toBeNull();
    expect(formatValue('D', undefined, 'en', glossary)).toBeNull();
  });
});

describe('times (§11G)', () => {
  it('24-hour, two digits: 14:00, 09:05, 00:30, with no am or pm', () => {
    for (const locale of ['en', 'hi']) {
      expect(['14:00', '09:05', '00:30', '23:59', '12:00'].map((t) => when({ time: t }, locale))).toEqual(['14:00', '09:05', '00:30', '23:59', '12:00']);
    }
  });

  it('property: every minute of the day reads back as the same HH:MM', () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 23 }), fc.integer({ min: 0, max: 59 }), fc.constantFrom('en', 'hi'), (h, m, locale) => {
      expect(when({ time: `${pad(h)}:${pad(m)}` }, locale)).toBe(`${pad(h)}:${pad(m)}`);
    }));
  });

  it('a moment is "day month" and a 24-hour time in the zone asked for', () => {
    const at = { dateTime: '2027-03-14T09:00:00Z', timeZone: 'Asia/Kolkata' };
    expect(when(at, 'en-IN')).toMatch(/^14 March\b.*\b14:30$/);
    expect(when(at, 'hi')).toMatch(/^14 मार्च .*14:30/);
    expect(when({ ...at, timeZone: 'UTC' }, 'en')).toMatch(/\b09:00$/);
    expect(when(at, 'en') ?? '').not.toMatch(/\b[ap]\.?m\b|20\d\d/i);
  });
});

describe('the fidelity check still sees every formatted digit', () => {
  const values: [string, string | null][] = [
    ['money', money(120000, 'en')],
    ['paise', money(12345.5, 'en-IN')],
    ['date', when({ date: '2027-03-14' }, 'en')],
    ['date (hi)', when({ date: '2027-03-14' }, 'hi')],
    ['time', when({ time: '14:00' }, 'en')],
    ['moment', when({ dateTime: '2027-03-14T09:00:00Z', timeZone: 'Asia/Kolkata' }, 'en')],
  ];

  it.each(values)('%s: no digit is left outside a token', (_name, formatted) => {
    expect(formatted).not.toBeNull();
    const p = protectSpans(`You pay ${formatted ?? ''} in all`, glossary);
    expect(p).not.toBeNull();
    expect(p?.spans.length).toBeGreaterThan(0);
    expect((p?.text ?? '').replace(/⟦[NDPT]\d+⟧/g, '')).not.toMatch(/\p{Nd}/u);
  });

  it('the span a writer cannot touch is the whole formatted price, not a part of it', () => {
    const price = money(120000, 'en') ?? '';
    expect(protectSpans(`Total ${price}`, glossary)?.spans.map((s) => s.original)).toEqual([price]);
  });
});
