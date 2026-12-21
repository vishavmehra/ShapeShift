// chunkText: how peer text longer than one block is split (PR-14, technical-doc §13).
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { chunkText, isBlank } from '../../src/cruse/chunk';

const isHigh = (s: string): boolean => /[\ud800-\udbff]$/.test(s);
const isLow = (s: string): boolean => /^[\udc00-\udfff]/.test(s);
const fragments = fc.oneof(fc.string({ unit: 'binary', maxLength: 30 }), fc.constantFrom(' ', '\n', '\n\n', '\t', '\u{1F600}'));
const texts = fc.array(fragments, { maxLength: 80 }).map((a) => a.join(''));

describe('chunkText', () => {
  it('gives the text back when joined, in pieces of at most max units, none empty', () => {
    fc.assert(
      fc.property(texts, fc.integer({ min: 2, max: 60 }), (text, max) => {
        const chunks = chunkText(text, max);
        expect(chunks.join('')).toBe(text);
        expect(chunks.every((c) => c.length > 0 && c.length <= max)).toBe(true);
      }),
      { numRuns: 400 },
    );
  });

  it('never cuts between the halves of a surrogate pair', () => {
    fc.assert(
      fc.property(texts, fc.integer({ min: 2, max: 40 }), (text, max) => {
        const chunks = chunkText(text, max);
        for (let i = 1; i < chunks.length; i += 1) {
          const [a, b] = [chunks[i - 1] ?? '', chunks[i] ?? ''];
          // A lone half in the original may sit at a cut; a whole pair may not be split.
          if (isHigh(a) && isLow(b)) expect(text.includes(a.slice(-1) + b.slice(0, 1))).toBe(false);
        }
      }),
      { numRuns: 400 },
    );
  });

  it('prefers a paragraph break, then a line break, then a space, then cuts hard', () => {
    expect(chunkText('aaaa\n\nbbb ccc', 10)).toEqual(['aaaa\n\n', 'bbb ccc']);
    expect(chunkText('aaaa\nbbbbb ccc', 10)).toEqual(['aaaa\n', 'bbbbb ccc']);
    expect(chunkText('aaaaaaa bbbbbb', 10)).toEqual(['aaaaaaa ', 'bbbbbb']);
    expect(chunkText('abcdefghijklmnop', 10)).toEqual(['abcdefghij', 'klmnop']);
  });

  it('makes nothing from nothing and keeps a short text whole', () => {
    expect(chunkText('', 10)).toEqual([]);
    expect(chunkText('short', 10)).toEqual(['short']);
  });

  it('calls only what shows nothing blank (a hidden character is not blank)', () => {
    expect(isBlank(' \n\t\u00a0')).toBe(true);
    expect(isBlank('\u200b')).toBe(false);
    expect(isBlank('\r')).toBe(false);
    expect(isBlank('a')).toBe(false);
  });
});
