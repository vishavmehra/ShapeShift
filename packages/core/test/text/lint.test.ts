// The copy lint (content.md §2): each rule fires on a crafted entry and stays quiet on a good one, and the
// keys this work owns pass it.
import { readFileSync } from 'node:fs';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { ERROR_MAX_SENTENCES, HEADING_MAX_WORDS, LABEL_MAX_WORDS, PLAIN_SENTENCE_MAX_WORDS } from '../../src/config/thresholds';
import { lintCopy, type LintRule } from '../../src/text/lint';
import type { CopyEntry } from '../../src/types';

const table = (pairs: Record<string, string>): ReadonlyMap<string, CopyEntry> => new Map(Object.entries(pairs).map(([k, text]) => [k, { text } as CopyEntry]));
const rules = (pairs: Record<string, string>): LintRule[] => lintCopy(table(pairs)).map((f) => f.rule);
const sentence = (n: number): string => `${Array.from({ length: n }, (_, i) => `w${i}`).join(' ')}.`;

describe('lint rules fire on a crafted entry', () => {
  it('a label over the word limit, and none at it (property)', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 12 }), (n) => {
        const found = rules({ 'action.go.label': Array.from({ length: n }, (_, i) => `w${i}`).join(' ') });
        expect(found.includes('label-words')).toBe(n > LABEL_MAX_WORDS);
      }),
    );
  });

  it('a heading over the limit; a token counts as one word', () => {
    expect(rules({ 'step.x.title': Array.from({ length: HEADING_MAX_WORDS + 1 }, () => 'a').join(' ') })).toEqual(['heading-words']);
    expect(rules({ 'step.x.title': `Step ⟦N1⟧ of ⟦N2⟧: ${'a '.repeat(HEADING_MAX_WORDS - 4).trim()}` })).toEqual([]);
  });

  it('a plain sentence over 15 words, where the standard one of the same length passes', () => {
    const text = sentence(PLAIN_SENTENCE_MAX_WORDS + 1);
    expect(rules({ 'step.x.hint.plain': text })).toEqual(['sentence-words']);
    expect(rules({ 'step.x.hint': text })).toEqual([]);
  });

  it('an error with more sentences than allowed', () => {
    const many = Array.from({ length: ERROR_MAX_SENTENCES + 1 }, (_, i) => `Sentence ${i}.`).join(' ');
    expect(rules({ 'error.x.required': many })).toEqual(['error-sentences']);
    expect(rules({ 'step.x.note': many })).toEqual([]);
  });

  it.each([
    ['number-word', 'You have two nights left'],
    ['patronising', 'Simply choose a room'],
    ['blame', 'You entered the wrong date'],
    ['condition-label', 'Dementia mode is on'],
  ] as const)('%s', (rule, text) => {
    expect(rules({ 'step.x.note': text })).toEqual([rule]);
  });

  it('leaves "One step at a time", digits, and model-facing keys alone', () => {
    expect(rules({ 'step.x.note': 'One step at a time', 'step.y.note': '2 nights, ₹4,200', 'reason.X': 'Simply refuse, you entered two things' })).toEqual([]);
  });

  it('names the key and the rule, never the words', () => {
    expect(lintCopy(table({ 'step.x.note': 'Simply choose' }))).toEqual([{ key: 'step.x.note', rule: 'patronising' }]);
  });
});

describe('the keys this work owns follow the copy rules', () => {
  const read = (path: string): Record<string, CopyEntry> => JSON.parse(readFileSync(new URL(`../../../../${path}`, import.meta.url), 'utf8')) as Record<string, CopyEntry>;
  const owned = (all: Record<string, CopyEntry>, prefixes: readonly string[]): ReadonlyMap<string, CopyEntry> =>
    new Map(Object.entries(all).filter(([k]) => prefixes.some((p) => k.startsWith(p))));

  it('core: progress, help, trust, teach-back, refusal, state and wait lines', () => {
    const mine = owned(read('packages/core/src/copy/en.json'), ['screen.progress', 'help.', 'trust.', 'teachback.', 'status.refused.', 'status.slow', 'status.still', 'state.', 'title.join']);
    expect(mine.size).toBeGreaterThan(10);
    expect(lintCopy(mine)).toEqual([]);
  });

  it('hotel: the teach-back lines and the visitor line for every refusal code', () => {
    const mine = owned(read('sites/hotel/copy/en.json'), ['teachback.', 'status.reason.']);
    expect(mine.size).toBeGreaterThanOrEqual(14);
    expect(lintCopy(mine)).toEqual([]);
  });
});
