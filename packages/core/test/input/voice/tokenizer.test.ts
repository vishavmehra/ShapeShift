// The id-to-words step, with a tiny tokenizer.json in the Hugging Face shape.
import { describe, expect, it } from 'vitest';
import { readTokenizer } from '../../../src/input/voice/tokenizer';

const bytes = (o: unknown): Uint8Array => new TextEncoder().encode(JSON.stringify(o));
const file = (vocab: Record<string, number>, added: unknown[] = []): Uint8Array => bytes({ added_tokens: added, model: { type: 'BPE', vocab } });

describe('readTokenizer', () => {
  const t = readTokenizer(
    file(
      {
        '<s>': 1,
        '</s>': 2,
        '\u2581open': 5,
        '\u2581the': 6,
        '\u2581door': 7,
        s: 8,
        '<0xC3>': 9,
        '<0xA9>': 10,
        '\u2581caf': 11,
        '<0x21>': 12,
      },
      [
        { id: 1, content: '<s>', special: true },
        { id: 2, content: '</s>', special: true },
      ],
    ),
  );

  it('turns ids into words, dropping the leading word mark', () => {
    expect(t?.decode([5, 6, 7])).toBe('open the door');
  });

  it('joins pieces that have no word mark, and rebuilds a letter from byte pieces', () => {
    expect(t?.decode([5, 6, 7, 8])).toBe('open the doors');
    expect(t?.decode([11, 9, 10])).toBe('caf\u00e9');
    expect(t?.decode([5, 12])).toBe('open!');
  });

  it('skips special ids and ids it does not know', () => {
    expect(t?.decode([1, 5, 999, 7, 2])).toBe('open door');
    expect(t?.decode([])).toBe('');
  });

  it.each([
    ['not JSON', new TextEncoder().encode('nope')],
    ['no model', bytes({})],
    ['no vocab', bytes({ model: {} })],
    ['an empty vocab', file({})],
    ['a vocab with a bad id', file({ a: -1 })],
    ['a vocab with a fractional id', file({ a: 1.5 })],
    ['a list as the vocab', bytes({ model: { vocab: [1, 2] } })],
  ])('is undefined for %s', (_what, b) => {
    expect(readTokenizer(b)).toBeUndefined();
  });
});
