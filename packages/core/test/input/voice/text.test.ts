// Pure text helpers: tokens, the small sound key, and the two overlaps the score is made of.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { dice, sameTokens, similarity, soundOf, tokens } from '../../../src/input/voice/text';

describe('tokens', () => {
  it('lowercases, drops punctuation and accents, and keeps an apostrophe out of the word', () => {
    expect(tokens("Don't  book it, Café!")).toEqual(['dont', 'book', 'it', 'cafe']);
    expect(tokens('  ')).toEqual([]);
    expect(tokens('room 2')).toEqual(['room', '2']);
  });

  it('is total: never throws and never returns an empty token', () => {
    fc.assert(fc.property(fc.string({ maxLength: 60 }), (s) => tokens(s).every((t) => t !== '')));
  });
});

describe('soundOf', () => {
  it.each([
    ['garden', 'gardin'], ['room', 'rum'], ['ok', 'okay'], ['night', 'knight'], ['photo', 'foto'], ['choose', 'chose'],
  ])('%s and %s sound the same', (a, b) => expect(soundOf(a)).toBe(soundOf(b)));

  it.each([['garden', 'suite'], ['room', 'sea'], ['yes', 'no']])('%s and %s do not', (a, b) => expect(soundOf(a)).not.toBe(soundOf(b)));

  it('leaves numbers and other scripts as they are', () => {
    expect(soundOf('2')).toBe('2');
    expect(soundOf('कमरा')).toBe('कमरा');
  });
});

describe('dice and similarity', () => {
  it('is 1 for the same words, 0 for none, and drops with extra words', () => {
    expect(dice(new Set(['a', 'b']), new Set(['a', 'b']))).toBe(1);
    expect(dice(new Set(['a']), new Set(['b']))).toBe(0);
    expect(dice(new Set(['a', 'b']), new Set(['a', 'b', 'c']))).toBeCloseTo(0.8);
    expect(dice(new Set(), new Set(['a']))).toBe(0);
  });

  it('sound alone is capped by the sound weight: a misspelling alone can never reach the ask floor', () => {
    expect(similarity(['gardn'], ['garden'], 0.6)).toBeCloseTo(0.4);
  });

  it('is symmetric, between 0 and 1, and 1 only for the same words', () => {
    const word = fc.constantFrom('garden', 'room', 'sea', 'view', 'book', 'back', 'two');
    fc.assert(
      fc.property(fc.array(word, { minLength: 1, maxLength: 4 }), fc.array(word, { minLength: 1, maxLength: 4 }), (a, b) => {
        const s = similarity(a, b, 0.6);
        return Math.abs(s - similarity(b, a, 0.6)) < 1e-12 && s >= 0 && s <= 1 + 1e-12 && (s < 1 - 1e-12 || sameTokens([...new Set(a)].sort(), [...new Set(b)].sort()));
      }),
    );
  });
});
