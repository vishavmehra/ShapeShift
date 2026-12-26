// PEER_OPTIONS_MAX (D-150): the most options of one peer choice on a screen. The rest is listed under
// "Some parts that did not fit", and the ones shown are the first ones, with their own positions.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { PEER_OPTIONS_MAX } from '../../src/config/thresholds';
import { mapPeer } from '../../src/cruse/mapper';
import type { MappedPeer } from '../../src/cruse/types';
import { CTX, input } from './oracle';

const map = (options: unknown[]): MappedPeer => mapPeer(input({ version: 1, components: [{ kind: 'choice', options }] }), CTX);
const room = (i: number) => ({ title: `Room ${i}` });
const rooms = (n: number) => Array.from({ length: n }, (_, i) => room(i));

describe('PEER_OPTIONS_MAX', () => {
  it('shows exactly the limit whole, and one more is listed', () => {
    const exact = map(rooms(PEER_OPTIONS_MAX));
    expect(exact.data.options).toHaveLength(PEER_OPTIONS_MAX);
    expect(exact.unadapted).toEqual([]);
    const over = map(rooms(PEER_OPTIONS_MAX + 1));
    expect(over.data.options).toHaveLength(PEER_OPTIONS_MAX);
    expect(over.unadapted).toEqual(['part']);
    expect(over.data.options.at(-1)?.id).toBe(String(PEER_OPTIONS_MAX - 1));
  });

  it('a thousand options cost nothing like a thousand', () => {
    const t0 = Date.now();
    expect(map(rooms(1000)).data.options).toHaveLength(PEER_OPTIONS_MAX);
    expect(Date.now() - t0).toBeLessThan(1000);
  });

  it('counts the options it can use: unusable ones do not take a place, and are listed', () => {
    const mixed = Array.from({ length: PEER_OPTIONS_MAX }, (_, i) => (i % 2 === 0 ? room(i) : { subtitle: 'no name' }));
    const m = map(mixed);
    expect(m.data.options).toHaveLength(PEER_OPTIONS_MAX / 2);
    expect(m.unadapted).toEqual(['part']);
  });

  it('for any count: the first usable options up to the limit, in order, and a listing exactly when anything is left out', () => {
    const option = fc.oneof({ weight: 4, arbitrary: fc.integer({ min: 0, max: 9999 }).map((n) => ({ title: `T${n}` })) }, { weight: 1, arbitrary: fc.constant({ meta: 'x' }) });
    fc.assert(
      fc.property(fc.array(option, { maxLength: PEER_OPTIONS_MAX * 2 + 20 }), (options) => {
        const m = map(options);
        const usable = options.flatMap((o, i) => ('title' in o ? [String(i)] : []));
        expect(m.data.options.map((o) => o.id)).toEqual(usable.slice(0, PEER_OPTIONS_MAX));
        expect(m.unadapted.includes('part')).toBe(usable.length > PEER_OPTIONS_MAX || usable.length < options.length);
      }),
      { numRuns: 200 },
    );
  });
});
