/** PR-10 (I4): token multiset preserved; locked terms exact. Positive and negative. */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { checkFidelity } from '../../src/text/fidelity';
import { glossary } from './glossary';

const vocab = ['please', 'choose', 'your', 'stay', 'dates', 'below', 'then', 'continue', 'when', 'for', 'the'];
const word = fc.constantFrom(...vocab);
const kind = fc.constantFrom('N', 'D', 'P', 'T');

/** Source parts: words and distinct tokens, never a raw protected span. */
const parts = fc
  .tuple(fc.array(word, { minLength: 1, maxLength: 8 }), fc.array(kind, { maxLength: 5 }))
  .map(([words, kinds]) => {
    const seen: Record<string, number> = {};
    const tokens = kinds.map((k) => `⟦${k}${(seen[k] = (seen[k] ?? 0) + 1)}⟧`);
    return [...words, ...tokens];
  });

const join = (p: readonly string[]): string => p.join(' ');

describe('checkFidelity: positive', () => {
  it('accepts any rewording that keeps the tokens (reordered, other words)', () => {
    fc.assert(
      fc.property(parts, fc.array(word, { maxLength: 4 }), fc.infiniteStream(fc.nat()), (p, extra, rnd) => {
        const tokens = p.filter((x) => x.startsWith('⟦'));
        const reworded = [...extra, ...tokens].sort((a, b) => (a < b ? 1 : -1)); // new order
        const out = reworded.length === 0 ? 'ok' : join(reworded);
        void rnd;
        return checkFidelity(join(p), out, glossary).ok;
      }),
      { numRuns: 500 },
    );
  });

  it('accepts the source itself', () => {
    fc.assert(fc.property(parts, (p) => checkFidelity(join(p), join(p), glossary).ok));
  });
});

describe('checkFidelity: negative (planted violations must fail)', () => {
  const withToken = parts.filter((p) => p.some((x) => x.startsWith('⟦')));
  const firstToken = (p: readonly string[]): string => p.find((x) => x.startsWith('⟦')) ?? '';
  const swap = (p: readonly string[], to: string): string =>
    join(p.map((x, i) => (i === p.indexOf(firstToken(p)) ? to : x)));

  const plants: [string, (p: readonly string[]) => string][] = [
    ['dropped token', (p) => join(p.filter((x) => x !== firstToken(p)).concat('x'))],
    ['duplicated token', (p) => join([...p, firstToken(p)])],
    ['token renumbered', (p) => swap(p, '⟦N99⟧')],
    ['token replaced by a digit', (p) => swap(p, '5')],
    ['token replaced by a price', (p) => swap(p, '₹1,299')],
    ['token replaced by a date', (p) => swap(p, '4 Jan 2027')],
    ['token replaced by a raw locked term', (p) => swap(p, 'Non-refundable')],
    ['token replaced by a Hindi locked term', (p) => swap(p, 'वापसी योग्य नहीं')],
    ['token replaced by a raw name', (p) => swap(p, 'Garden room')],
    ['token replaced by a Hindi digit', (p) => swap(p, '५')],
    ['half token', (p) => swap(p, '⟦N1')],
  ];
  it.each(plants)('%s', (_name, plant) => {
    fc.assert(fc.property(withToken, (p) => !checkFidelity(join(p), plant(p), glossary).ok), { numRuns: 200 });
  });

  it('rejects raw protected spans even when the source has no tokens', () => {
    for (const bad of ['Book now for 5', 'Non-refundable rooms', 'The Garden room', 'Arrive 10:30']) {
      expect(checkFidelity('Book now', bad, glossary).faults).toContain('raw');
    }
  });

  it('rejects an empty rewrite and stray brackets, naming the fault', () => {
    expect(checkFidelity('Book ⟦P1⟧', '', glossary).faults).toContain('empty');
    expect(checkFidelity('Book ⟦P1⟧', 'Book ⟦P1⟧⟧', glossary).faults).toContain('brackets');
    expect(checkFidelity('Total ⟦N1⟧', 'Sum ⟦N2⟧', glossary).faults).toContain('tokens');
  });

  it('tolerates raw spans the source itself already had (legacy copy)', () => {
    expect(checkFidelity('Wi-Fi 24 hours', 'Wi-Fi all of 24 hours', glossary).ok).toBe(true);
    expect(checkFidelity('Wi-Fi 24 hours', 'Wi-Fi 25 hours', glossary).ok).toBe(false);
  });
});
