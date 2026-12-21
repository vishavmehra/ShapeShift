import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { splitParagraphs } from '../../src/catalog/paragraphs';

const nonSpace = (text: string): string => text.replace(/\s+/g, '');

describe('splitParagraphs', () => {
  it('returns no paragraph for empty or blank text', () => {
    expect(splitParagraphs('')).toEqual([]);
    expect(splitParagraphs(' \n\n \n ')).toEqual([]);
  });

  it('keeps a single paragraph whole', () => {
    expect(splitParagraphs('Breakfast is included.')).toEqual(['Breakfast is included.']);
  });

  it('splits at blank lines in every line-break style', () => {
    expect(splitParagraphs('One.\n\nTwo.')).toEqual(['One.', 'Two.']);
    expect(splitParagraphs('One.\r\n\r\nTwo.\r\rThree.')).toEqual(['One.', 'Two.', 'Three.']);
    expect(splitParagraphs('One.\n\n\n\nTwo.')).toEqual(['One.', 'Two.']);
  });

  it('turns a single line break into a space', () => {
    expect(splitParagraphs('Check-in from 14:00,\nafter housekeeping.')).toEqual([
      'Check-in from 14:00, after housekeeping.',
    ]);
  });

  it('keeps markup characters as plain text', () => {
    expect(splitParagraphs('<img src=x onerror=alert(1)>')).toEqual(['<img src=x onerror=alert(1)>']);
  });

  it('property: never loses or reorders a visible character, never emits an empty paragraph', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'binary' }), (text) => {
        const parts = splitParagraphs(text);
        expect(nonSpace(parts.join(' '))).toBe(nonSpace(text));
        expect(parts.every((p) => p !== '' && p === p.trim() && !/[\r\n]/.test(p))).toBe(true);
      }),
    );
  });
});
