// The total of peer text on one screen (D-149, PEER_TOTAL_MAX_CHARS): at most the cap is shown, what
// is left out is listed under "Some parts that did not fit", and what is shown is the start of what
// the peer sent, never a different piece.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { PEER_TEXT_MAX_CHARS, PEER_TOTAL_MAX_CHARS } from '../../src/config/thresholds';
import { mapPeer } from '../../src/cruse/mapper';
import type { MappedPeer } from '../../src/cruse/types';
import { CTX, input } from './oracle';

const map = (...components: unknown[]): MappedPeer => mapPeer(input({ version: 1, components }), CTX);
const report = (markdown: string) => ({ kind: 'report', markdown });
const shownText = (m: MappedPeer): string => [...m.data.blocks, ...m.data.more].join('');
const shownTotal = (m: MappedPeer): number =>
  [...m.data.blocks, ...m.data.more, ...m.data.options.map((o) => o.label)].reduce((n, t) => n + t.length, 0);
const cut = (n: number): string => 'a'.repeat(n); // no break anywhere: blocks are cut at exactly PEER_TEXT_MAX_CHARS

describe('PEER_TOTAL_MAX_CHARS', () => {
  it('shows a text of exactly the total, whole', () => {
    const m = map(report(cut(PEER_TOTAL_MAX_CHARS)));
    expect(shownTotal(m)).toBe(PEER_TOTAL_MAX_CHARS);
    expect(m.unadapted).toEqual([]);
    expect(shownText(m)).toBe(cut(PEER_TOTAL_MAX_CHARS));
  });

  it('one character over: the total is shown and the rest is listed, never dropped silently', () => {
    const m = map(report(cut(PEER_TOTAL_MAX_CHARS + 1)));
    expect(shownTotal(m)).toBe(PEER_TOTAL_MAX_CHARS);
    expect(m.unadapted).toEqual(['part']);
    expect(JSON.stringify(m.plan)).toContain('peer.unadapted.part');
  });

  it('a megabyte is cut the same way, and fast', () => {
    const t0 = Date.now();
    const m = map(report(cut(1_000_000)));
    expect(shownTotal(m)).toBe(PEER_TOTAL_MAX_CHARS);
    expect(m.unadapted).toEqual(['part']);
    expect(Date.now() - t0).toBeLessThan(2000);
  });

  it('is shared by every component, in reading order: later text is the first to go', () => {
    const m = map(report(cut(PEER_TOTAL_MAX_CHARS - 10)), report('b'.repeat(500)), { kind: 'info', fields: { late: 'x' } });
    expect(shownTotal(m)).toBeLessThanOrEqual(PEER_TOTAL_MAX_CHARS);
    expect(shownText(m)).not.toContain('b');
    expect(shownText(m)).not.toContain('late');
    expect(m.unadapted).toEqual(['part']);
  });

  it('counts the labels of choices too, and stops listing options once the total is spent', () => {
    const options = Array.from({ length: 30 }, (_, i) => ({ title: `${String(i).padStart(2, '0')}${'o'.repeat(PEER_TEXT_MAX_CHARS - 2)}` }));
    const m = map({ kind: 'choice', options });
    expect(m.data.options).toHaveLength(PEER_TOTAL_MAX_CHARS / PEER_TEXT_MAX_CHARS);
    expect(m.data.options.map((o) => o.id)).toEqual(Array.from({ length: m.data.options.length }, (_, i) => String(i)));
    expect(shownTotal(m)).toBeLessThanOrEqual(PEER_TOTAL_MAX_CHARS);
    expect(m.unadapted).toEqual(['part']);
  });

  it('for any length: at most the total is shown, a text that fits is whole, one that does not is listed and shown from its start', () => {
    const word = fc.constantFrom('alpha', 'beta', 'gamma\n\n', 'delta\n', 'epsilon', 'zeta zeta');
    const text = fc
      .tuple(fc.integer({ min: PEER_TOTAL_MAX_CHARS - 4000, max: PEER_TOTAL_MAX_CHARS + 9000 }), fc.array(word, { minLength: 1, maxLength: 40 }))
      .map(([len, words]) => Array.from({ length: Math.ceil(len / 4) }, (_, i) => words[i % words.length]).join(' ').slice(0, len).trimEnd());
    fc.assert(
      fc.property(text, (t) => {
        const m = map(report(t));
        expect(shownTotal(m)).toBeLessThanOrEqual(PEER_TOTAL_MAX_CHARS);
        expect(t.startsWith(shownText(m))).toBe(true); // the start, in order, with nothing changed
        if (t.length <= PEER_TOTAL_MAX_CHARS) {
          expect(m.unadapted).toEqual([]);
          expect(shownText(m)).toBe(t);
        } else {
          expect(m.unadapted).toEqual(['part']);
          expect(shownText(m).length).toBeGreaterThan(PEER_TOTAL_MAX_CHARS - PEER_TEXT_MAX_CHARS); // a block short at most
        }
      }),
      { numRuns: 150 },
    );
  });
});
