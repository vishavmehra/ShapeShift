import { describe, expect, it } from 'vitest';
import { createSplitter, type Part } from '../../src/concierge/sentences';

const texts = (parts: readonly Part[]): string[] => parts.map((p) => (p.kind === 'sentence' ? p.text : `SUGGEST ${p.id}`));

describe('createSplitter', () => {
  it('hands over a sentence only when text follows its full stop', () => {
    const s = createSplitter('en-IN');
    expect(s.feed('The Garden room has a step-free entrance.')).toEqual([]);
    expect(texts(s.feed(' It costs 4500 per night'))).toEqual(['The Garden room has a step-free entrance.']);
    expect(texts(s.flush())).toEqual(['It costs 4500 per night']);
  });
  it('does not cut a decimal that arrives in two chunks', () => {
    const s = createSplitter('en-IN');
    expect([...s.feed('It costs 4.'), ...s.feed('5 thousand')]).toEqual([]);
    expect(texts(s.flush())).toEqual(['It costs 4.5 thousand']);
  });
  it('parses the SUGGEST line and never shows it as a sentence', () => {
    const s = createSplitter('en-IN');
    const got = [...s.feed('Yes it is.\nSUG'), ...s.feed('GEST: review\n'), ...s.flush()];
    expect(texts(got)).toEqual(['Yes it is.', 'SUGGEST review']);
  });
  it('holds a line that may still become SUGGEST, and releases it when it is not', () => {
    const s = createSplitter('en-IN');
    expect(s.feed('Sug')).toEqual([]);
    expect(texts(s.feed('gested arrival is noon. Next'))).toEqual([]); // still "suggest…": held until the line ends
    expect(texts(s.flush())).toEqual(['Suggested arrival is noon.', 'Next']);
  });
  it('accepts a trailing full stop on the id and any case', () => {
    const s = createSplitter('en-IN');
    s.feed('suggest: review.');
    expect(texts(s.flush())).toEqual(['SUGGEST review']);
  });
  it('splits a finished multi-sentence line and keeps memory bounded', () => {
    const s = createSplitter('en-IN');
    expect(texts([...s.feed('One thing. Another thing!\n'), ...s.flush()])).toEqual(['One thing.', 'Another thing!']);
    const long = createSplitter('en-IN');
    expect(long.feed('word '.repeat(100)).length).toBe(1); // 500 characters with no full stop: emitted (and then rejected by the check)
  });
  it('gives the same sentences however the text is cut into chunks', () => {
    const whole = 'The room costs 4,500. Breakfast is extra: 300 per person. Ask the desk about anything else.';
    for (const size of [1, 2, 3, 7, 13]) {
      const s = createSplitter('en-IN');
      const got: Part[] = [];
      for (let i = 0; i < whole.length; i += size) got.push(...s.feed(whole.slice(i, i + size)));
      got.push(...s.flush());
      expect(texts(got)).toEqual(['The room costs 4,500.', 'Breakfast is extra: 300 per person.', 'Ask the desk about anything else.']);
    }
  });
});

describe('createSplitter and abbreviations', () => {
  it('does not end a sentence at "Rs." before an amount, however the text is cut', () => {
    const s = createSplitter('en-IN');
    expect([...s.feed('It costs Rs. '), ...s.feed('4500 per night. ')]).toEqual([]);
    expect(texts([...s.feed('Taxes extra.'), ...s.flush()])).toEqual(['It costs Rs. 4500 per night.', 'Taxes extra.']);
  });
  it('ends a sentence before a capital letter, or a letter of a script with no case', () => {
    const s = createSplitter('hi-IN');
    expect(texts([...s.feed('कमरा खाली है। '), ...s.feed('कीमत सही है।'), ...s.flush()])).toEqual(['कमरा खाली है।', 'कीमत सही है।']);
  });
});
