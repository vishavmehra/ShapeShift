/**
 * Pure date rules behind ss-date (src/catalog/date-parts.ts). Node, no DOM.
 * Component behaviour is covered by ss-date.pw.ts.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  dateProblem,
  isoFromParts,
  isRealDate,
  partsFromIso,
  validIso,
  windowYears,
  yearOptions,
} from '../../src/catalog/date-parts';

const parts = (day: string, month: string, year: string): { day: string; month: string; year: string } => ({
  day,
  month,
  year,
});

describe('isRealDate', () => {
  it('knows month lengths and leap years', () => {
    expect(isRealDate(2027, 2, 29)).toBe(false);
    expect(isRealDate(2028, 2, 29)).toBe(true);
    expect(isRealDate(2100, 2, 29)).toBe(false); // divisible by 100, not by 400
    expect(isRealDate(2000, 2, 29)).toBe(true);
    expect(isRealDate(2027, 4, 31)).toBe(false);
    expect(isRealDate(2027, 12, 31)).toBe(true);
    expect(isRealDate(2027, 13, 1)).toBe(false);
    expect(isRealDate(2027, 0, 1)).toBe(false);
    expect(isRealDate(2027, 1, 0)).toBe(false);
  });

  it('keeps years 0 to 99 as written (no 1900 offset)', () => {
    expect(isRealDate(99, 12, 31)).toBe(true);
    expect(isRealDate(4, 2, 29)).toBe(true);
    expect(isRealDate(1, 2, 29)).toBe(false);
  });

  it('rejects non-integers', () => {
    expect(isRealDate(2027, 1.5, 1)).toBe(false);
    expect(isRealDate(Number.NaN, 1, 1)).toBe(false);
  });
});

describe('ISO round trip', () => {
  it('property: every real date survives parts and back', () => {
    fc.assert(
      fc.property(fc.date({ min: new Date('1900-01-01'), max: new Date('2200-12-31'), noInvalidDate: true }), (d) => {
        const iso = d.toISOString().slice(0, 10);
        expect(isoFromParts(partsFromIso(iso))).toBe(iso);
        expect(validIso(iso)).toBe(iso);
      }),
    );
  });

  it('property: parts that are not a real day never produce an ISO date', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 12 }), fc.integer({ min: 29, max: 31 }), fc.integer({ min: 1900, max: 2200 }), (m, d, y) => {
        const iso = isoFromParts(parts(String(d), String(m), String(y)));
        expect(iso === null).toBe(!isRealDate(y, m, d));
      }),
    );
  });

  it('rejects malformed and impossible strings', () => {
    for (const bad of [null, '', '2027-2-3', '2027-02-30', '27-02-03', '2027-13-01', 'tomorrow']) {
      expect(partsFromIso(bad)).toEqual(parts('', '', ''));
      expect(validIso(bad)).toBeNull();
    }
  });

  it('unpads select values and pads the ISO string', () => {
    expect(partsFromIso('2027-03-04')).toEqual(parts('4', '3', '2027'));
    expect(isoFromParts(parts('4', '3', '2027'))).toBe('2027-03-04');
  });
});

describe('dateProblem', () => {
  const min = '2027-03-01';
  const max = '2027-03-31';

  it('names each problem as a code, in a fixed order', () => {
    expect(dateProblem(parts('', '', ''), min, max)).toBe('empty');
    expect(dateProblem(parts('4', '', ''), min, max)).toBe('incomplete');
    expect(dateProblem(parts('4', '3', ''), min, max)).toBe('incomplete');
    expect(dateProblem(parts('31', '2', '2027'), min, max)).toBe('impossible');
    expect(dateProblem(parts('28', '2', '2027'), min, max)).toBe('before-min');
    expect(dateProblem(parts('1', '4', '2027'), min, max)).toBe('after-max');
    expect(dateProblem(parts('1', '3', '2027'), min, max)).toBeNull(); // min is inclusive
    expect(dateProblem(parts('31', '3', '2027'), min, max)).toBeNull(); // max is inclusive
  });

  it('without bounds any real date is fine', () => {
    expect(dateProblem(parts('29', '2', '2028'), null, null)).toBeNull();
  });

  it('property: a date is reported inside min..max exactly when it lies between them', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 28 }), fc.integer({ min: 1, max: 12 }), (d, m) => {
        const iso = isoFromParts(parts(String(d), String(m), '2027'));
        if (iso === null) throw new Error('unreachable: day <= 28 always exists');
        const expected = iso < min ? 'before-min' : iso > max ? 'after-max' : null;
        expect(dateProblem(parts(String(d), String(m), '2027'), min, max)).toBe(expected);
      }),
    );
  });
});

describe('windowYears', () => {
  // The window is calendar days from the caller's local date: never a fixed number of hours.
  it('gives the year of today and the year of today + N days', () => {
    expect(windowYears(new Date(2026, 11, 21, 9), 365)).toEqual(['2026', '2027']);
    expect(windowYears(new Date(2027, 5, 15, 9), 365)).toEqual(['2027', '2028']);
    expect(windowYears(new Date(2027, 0, 1, 0, 30), 365)).toEqual(['2027', '2028']);
  });

  it('stays in one year when the window ends in the same year (1 Jan of a leap year + 365 days is 31 Dec)', () => {
    expect(windowYears(new Date(2028, 0, 1, 0, 30), 365)).toEqual(['2028', '2028']);
    expect(windowYears(new Date(2026, 11, 21), 10)).toEqual(['2026', '2026']);
  });

  it('feeds yearOptions: every year from today to the end of the window', () => {
    expect(yearOptions(windowYears(new Date(2026, 11, 21), 365), 2026)).toEqual([2026, 2027]);
    expect(yearOptions(windowYears(new Date(2026, 11, 21), 730), 2026)).toEqual([2026, 2027, 2028]);
  });
});

describe('yearOptions', () => {
  it('spans min, max, the value and the current selection', () => {
    expect(yearOptions(['2027-01-01', '2028-12-31', null, ''], 2026)).toEqual([2027, 2028]);
    expect(yearOptions(['2027-01-01', '2028-12-31', '2031-01-01', ''], 2026)).toEqual([2027, 2028, 2029, 2030, 2031]);
    expect(yearOptions(['2027-01-01', '2028-12-31', null, '2025'], 2026)).toEqual([2025, 2026, 2027, 2028]);
  });

  it('falls back to the given year when nothing is known', () => {
    expect(yearOptions([null, null, null, ''], 2026)).toEqual([2026]);
    expect(yearOptions(['2027-05-05', null], 2026)).toEqual([2027]);
  });

  it('ignores candidates that are not a year', () => {
    expect(yearOptions(['soon', '', null], 2026)).toEqual([2026]);
  });
});
