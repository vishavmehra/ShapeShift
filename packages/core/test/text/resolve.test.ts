import { describe, expect, it } from 'vitest';
import { wrapModelText } from '../../src/text/model-text';
import { resolveCopy } from '../../src/text/resolve';
import type { ResolveContext } from '../../src/text/resolve';
import { buildCopyTable, missingKeys, tokenNames } from '../../src/text/tables';
import type { CopyKey, CopyTable, CopyTableFile } from '../../src/types';
import { glossary } from './glossary';

const file = {
  meta: { locale: 'en-IN', version: 1 },
  'review.total': { text: 'Total: ⟦N1⟧', params: ['total'], noModel: true },
  'step.total': { text: 'Total: ⟦N1⟧', params: ['total'] },
  'review.cancellation': { text: 'Cancellation: ⟦T1⟧', params: ['term'], noModel: true },
  'action.book_room.label': { text: 'Book ⟦P1⟧', boundTo: 'book_room', params: ['roomName'] },
  'error.date.full': { text: 'Full. Nearest dates: ⟦D1⟧ and ⟦D2⟧.', params: ['a', 'b'] },
  'step.dates.title': { text: 'When do you arrive?' },
  'step.dates.title.plain': { text: 'Your arrival day' },
} as unknown as CopyTableFile;

const built = buildCopyTable(file);
if (!built.ok) throw new Error('fixture table must build');
const table: CopyTable = built.table;
const key = (k: string): CopyKey => k as CopyKey;
const ctx = (over: Partial<ResolveContext> = {}): ResolveContext => ({
  locale: 'en-IN', glossary, values: {}, ...over,
});

const text = (k: string, c: ResolveContext): string | undefined => {
  const r = resolveCopy(table, key(k), c);
  return r.ok ? r.value.text : undefined;
};

describe('resolveCopy', () => {
  it('fills numbers and money by locale', () => {
    expect(text('review.total', ctx({ values: { total: { money: 12345.5, currency: 'INR' } } }))).toBe('Total: ₹12,345.50');
    expect(text('review.total', ctx({ values: { total: 3 } }))).toBe('Total: 3');
    expect(text('review.total', ctx({ locale: 'hi-IN', values: { total: { money: 1000, currency: 'INR' } } }))).toBe('Total: ₹1,000.00');
  });

  it('fills dates and times through Intl, in UTC for date-only values', () => {
    const r = text('error.date.full', ctx({ values: { a: { date: '2027-01-04' }, b: { date: '2027-01-05' } } }));
    expect(r).toBe('Full. Nearest dates: 4 Jan 2027 and 5 Jan 2027.');
  });

  it('renders a locked term only from the glossary, by language', () => {
    expect(text('review.cancellation', ctx({ values: { term: 'T.nonRefundable' } }))).toBe('Cancellation: Non-refundable');
    expect(text('review.cancellation', ctx({ locale: 'hi-IN', values: { term: 'T.nonRefundable' } }))).toBe(
      'Cancellation: वापसी योग्य नहीं',
    );
  });

  it('refuses a locked term that is not in the glossary, even if data supplies the words', () => {
    expect(text('review.cancellation', ctx({ values: { term: 'Refundable if you like' } }))).toBeUndefined();
    expect(text('review.cancellation', ctx({ values: { term: 'T.madeUp' } }))).toBeUndefined();
  });

  it('uses a glossary name when the value is a name id, else the data string as written', () => {
    expect(text('action.book_room.label', ctx({ values: { roomName: 'garden' } }))).toBe('Book Garden room');
    expect(text('action.book_room.label', ctx({ values: { roomName: 'Lotus room' } }))).toBe('Book Lotus room');
  });

  it('errors name the param, not the value', () => {
    const r = resolveCopy(table, key('review.total'), ctx({ values: { total: Number.NaN } }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.detail).toBe('review.total: bad value for param total');
    expect(resolveCopy(table, key('review.total'), ctx()).ok).toBe(false);
    expect(resolveCopy(table, key('nope.key'), ctx()).ok).toBe(false);
  });

  it('prefers the .plain variant only when asked', () => {
    expect(text('step.dates.title', ctx())).toBe('When do you arrive?');
    expect(text('step.dates.title', ctx({ plain: true }))).toBe('Your arrival day');
    expect(text('review.total', ctx({ plain: true, values: { total: 1 } }))).toBe('Total: 1');
  });
});

describe('model text (R4, I4)', () => {
  const values = { total: { money: 500, currency: 'INR' } };

  it('is used when it keeps every token and invents no number or term', () => {
    const r = resolveCopy(table, key('step.total'), ctx({ values, model: wrapModelText('You pay ⟦N1⟧ in all') }));
    expect(r.ok && r.value.text).toBe('You pay ₹500.00 in all');
    expect(r.ok && r.value.usedModel).toBe(true);
  });

  it.each([
    ['a changed price', 'You pay ₹5 in all'],
    ['a dropped token', 'You pay nothing'],
    ['a duplicated token', 'You pay ⟦N1⟧ and ⟦N1⟧'],
    ['a stray bracket', 'You pay ⟦N1⟧⟧'],
    ['an invented fee', 'You pay ⟦N1⟧ plus 50 fee'],
  ])('falls back to the original copy on %s', (_n, bad) => {
    const r = resolveCopy(table, key('step.total'), ctx({ values, model: wrapModelText(bad) }));
    expect(r.ok && r.value.text).toBe('Total: ₹500.00');
    expect(r.ok && r.value.fellBack).toBe(true);
  });

  it('cannot reach a string by accident: coercion throws and the box is frozen', () => {
    const m = wrapModelText('<img src=x onerror=alert(1)>');
    expect(() => `${m as unknown as string}`).toThrow(TypeError);
    expect(() => String(m)).toThrow(TypeError);
    expect(Object.isFrozen(m)).toBe(true);
  });

  it('a forged ModelText (plain string or object) is rejected, original copy used', () => {
    for (const forged of ['Total: 9', { x: 1 }]) {
      const r = resolveCopy(table, key('step.total'), ctx({ values, model: forged as never }));
      expect(r.ok && r.value.text).toBe('Total: ₹500.00');
    }
  });
});

describe('buildCopyTable and tokenNames', () => {
  const bad = (extra: Record<string, unknown>): boolean =>
    buildCopyTable({ meta: { locale: 'en', version: 1 }, ...extra } as unknown as CopyTableFile).ok;

  it('rejects params length that differs from the token count', () => {
    expect(bad({ 'a.b': { text: 'x ⟦N1⟧', params: [] } })).toBe(false);
    expect(bad({ 'a.b': { text: 'x', params: ['p'] } })).toBe(false);
    expect(bad({ 'a.b': { text: 'x ⟦N1⟧ ⟦N1⟧', params: ['p'] } })).toBe(true);
  });

  it('rejects action keys without boundTo and malformed tokens', () => {
    expect(bad({ 'action.go.label': { text: 'Go' } })).toBe(false);
    expect(bad({ 'action.go.label': { text: 'Go', boundTo: 'go' } })).toBe(true);
    expect(bad({ 'a.b': { text: 'x ⟦N1' } })).toBe(false);
  });

  it('maps the i-th distinct token to params[i], by order of appearance', () => {
    const entry = { text: '⟦D2⟧ then ⟦D1⟧', params: ['later', 'first'] };
    expect([...tokenNames(entry)]).toEqual([['D2', 'later'], ['D1', 'first']]);
  });

  it('reports keys missing from another locale (content.md §3.3)', () => {
    const hi = buildCopyTable({ meta: { locale: 'hi-IN', version: 1 }, 'step.dates.title': { text: 'x' } } as unknown as CopyTableFile);
    expect(hi.ok && missingKeys(table, hi.table)).toContain('review.total');
    expect(hi.ok && missingKeys(table, hi.table)).not.toContain('step.dates.title');
  });
});
