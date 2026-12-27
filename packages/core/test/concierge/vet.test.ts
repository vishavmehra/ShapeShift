import { describe, expect, it } from 'vitest';
import { buildEvidence } from '../../src/concierge/evidence';
import { tidy, vetSentence } from '../../src/concierge/vet';
import { ctx, GARDEN, glossary } from './fixtures';

const ok = (s: string, sources: readonly unknown[] = [GARDEN], currency?: string): string | false => {
  const v = vetSentence(s, ctx(sources, currency));
  return v.ok ? v.text : false;
};
const fault = (s: string, sources: readonly unknown[] = [GARDEN], currency?: string): string | undefined => {
  const v = vetSentence(s, ctx(sources, currency));
  return v.ok ? undefined : v.fault;
};

describe('numbers and money', () => {
  it('shows a sentence whose numbers are in the tool data, however they are written', () => {
    expect(ok('The Garden room costs 4500 per night.')).toBe('The Garden room costs 4500 per night.');
    expect(ok('It is ₹4,500 a night plus a ₹300 cleaning fee.', [GARDEN], 'INR')).toBeTruthy();
    expect(ok('Two nights come to ₹9,300.', [GARDEN], 'INR')).toBeTruthy(); // 2 as a word, 9300 from "₹9,300"
  });
  it('rejects a number that is not in the data', () => {
    expect(fault('The Garden room costs 4600 per night.')).toBe('number');
    expect(fault('A 10% discount applies.')).toBe('number');
    expect(fault('It has three beds.')).toBe('number'); // number words count
    expect(fault('It has 3 beds.')).toBe('number');
  });
  it('rejects a different currency for a known amount', () => {
    expect(fault('It costs $4,500 a night.', [GARDEN], 'INR')).toBe('number');
    expect(ok('It costs ₹4,500 a night.', [GARDEN], 'INR')).toBeTruthy();
  });
  it('shows nothing when there is no evidence at all', () => {
    expect(fault('It costs 4500.', [])).toBe('number');
    expect(ok('Please ask at the front desk.', [])).toBeTruthy();
  });
  it('reads numbers out of a truncated JSON preview like any text', () => {
    expect(ok('The rate is 4500.', ['{"room":"garden","nightlyRate":4500,"cleaning'])).toBeTruthy();
  });
});

describe('dates and times', () => {
  it('matches a written date to an ISO date in the data', () => {
    expect(ok('Check-in is on 14 March.')).toBeTruthy();
    expect(ok('Check-in is on March 14, 2027.')).toBeTruthy();
    expect(fault('Check-in is on 15 March.')).toBe('date');
    expect(fault('Check-in is on 14 March 2028.')).toBe('date');
  });
  it('matches a time of day', () => {
    expect(ok('Check-in starts at 3:00 pm.', [{ from: '15:00' }])).toBeTruthy();
    expect(fault('Check-in starts at 4:00 pm.', [{ from: '15:00' }])).toBe('date');
  });
  it('does not read a date out of a longer digit run (PR concierge-1 counterexample, CI 2026-12-27)', () => {
    // Before: "2026-12-312" was the date 2026-12-31 and the number 2, both in the data, so it was shown.
    expect(ok('You leave on 2026-12-31.', ['2026-12-31', { count: '2' }])).toBeTruthy();
    expect(fault('You leave on 2026-12-312.', ['2026-12-31', { count: '2' }])).toBe('number');
  });
});

describe('names and locked terms', () => {
  it('needs a locked term to be in the data, and shows it as the owner wrote it', () => {
    const text = ok('This room has free cancellation until 48 hours before arrival.');
    expect(text).toBe('This room has Free cancellation until 48 hours before arrival.');
  });
  it('rejects a locked term the data does not carry', () => {
    expect(fault('This room is non-refundable.')).toBe('term');
    expect(ok('This room is non-refundable.', [{ cancellation: 'T.nonRefundable' }])).toBe('This room is Non-refundable.');
  });
  it('does not let the 48 inside a locked term stand for a loose 48', () => {
    expect(fault('You can cancel up to 48 hours ahead.')).toBe('number');
  });
  it('rejects a room name the data does not carry', () => {
    expect(fault('The Harbour suite is also step-free.')).toBe('name');
    expect(ok('The Garden room is step-free.')).toBe('The Garden room is step-free.');
  });
  it('treats a value named like an Object property as plain text', () => {
    const e = buildEvidence([{ a: 'constructor', b: '__proto__', c: 'toString' }], glossary, { maxNodes: 100 });
    expect(e.names.size + e.terms.size).toBe(0);
  });
});

describe('what a sentence may not be', () => {
  it.each([
    ['markup', 'Try <b>this</b> room.', 'chars'],
    ['a link', 'See https://evil.example/x for the room.', 'chars'],
    ['an entity', 'Rooms &amp; suites.', 'chars'],
    ['a zero-width space', 'Room\u200Bs are quiet.', 'chars'],
    ['a bidi override', 'Rooms \u202Eare quiet.', 'chars'],
    ['a stray bracket', 'Rooms ⟦ are quiet.', 'brackets'],
    ['its own placeholder', 'The rate is ⟦N1⟧.', 'tokens'],
    ['a suggestion in the middle of a sentence', 'Go on, SUGGEST: review.', 'suggest'],
    ['more than the length cap', `${'word '.repeat(80)}end.`, 'length'],
  ] as const)('rejects %s', (_label, s, why) => {
    expect(fault(s)).toBe(why);
  });
  it('drops list marks and emphasis instead of showing them', () => {
    expect(tidy('- **Breakfast** is `extra`.')).toBe('Breakfast is extra.');
    expect(ok('1. The Garden room is step-free.')).toBe('The Garden room is step-free.');
  });
});
