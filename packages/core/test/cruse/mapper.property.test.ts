// PR-14: the CRUSE mapper (testing.md §2, protected). Positive: for everything a peer can send, the
// mapping keeps every rule in `oracle.ts`. Negative: each wrong mapper below breaks a rule, so the
// property is shown able to fail. Do not weaken either side.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { mapPeer } from '../../src/cruse/mapper';
import type { MappedPeer } from '../../src/cruse/types';
import { PEER_OPTIONS_MAX, PEER_TOTAL_MAX_CHARS } from '../../src/config/thresholds';
import { PAYLOAD, arbCruse } from './arb-cruse';
import { violations } from './oracle';
import type { Mapper } from './oracle';

// endOnFailure: a wrong mapper only has to be caught, so there is no shrinking to wait for.
const holds = (map: Mapper, runs: number, endOnFailure = false): fc.RunDetails<[unknown]> =>
  fc.check(fc.property(arbCruse(), (p) => violations(map, p).length === 0), { numRuns: runs, endOnFailure });

describe('PR-14 the mapper keeps its rules for everything a peer can send', () => {
  it('breaks none of them over 600 presentations', () => {
    const r = holds(mapPeer, 600);
    expect(r.failed ? violations(mapPeer, r.counterexample?.[0]) : []).toEqual([]);
  }, 60_000); // tens of thousands of characters per presentation, rendered and checked each time
});

const retouch = (f: (m: MappedPeer, presentation: unknown) => MappedPeer): Mapper => (i, c) => f(mapPeer(i, c), i.presentation);
const withNodes = (m: MappedPeer, nodes: MappedPeer['plan']['nodes']): MappedPeer => ({ ...m, plan: { ...m.plan, nodes } });

describe('PR-14 negative: each wrong mapper is caught', () => {
  const wrong: Record<string, Mapper> = {
    'shows html': retouch((m, p) => ({ ...m, data: { ...m.data, blocks: [...m.data.blocks, ...(JSON.stringify(p).includes(PAYLOAD) ? [PAYLOAD] : [])] } })),
    'drops a table without listing it': retouch((m) => ({ ...m, unadapted: m.unadapted.filter((k) => k !== 'table') })),
    'drops an action without listing it': retouch((m) => ({ ...m, unadapted: m.unadapted.filter((k) => k !== 'action') })),
    'puts peer text into the plan': retouch((m) => withNodes(m, [...m.plan.nodes, { c: 'ss-text-block', text: m.data.blocks[0] ?? 'x' } as never])),
    'never splits long text': retouch((m) => ({ ...m, data: { ...m.data, blocks: m.data.blocks.length > 0 ? [[...m.data.blocks, ...m.data.more].join('')] : [], more: [] } })),
    'cuts long text and drops the rest': retouch((m) => ({ ...m, data: { ...m.data, more: [] } })),
    'hides split text without a disclosure': retouch((m) => ({ ...m, plan: { ...m.plan, moreDetails: [] } })),
    'always uses cards': retouch((m) => withNodes(m, m.plan.nodes.map((n) => (n.c === 'ss-choice-list' ? { ...n, c: 'ss-choice-cards' } : n)))),
    'does not name the peer': retouch((m) => withNodes(m, m.plan.nodes.map((n, i) => (i === 0 ? { ...n, text: 'screen.part' as never } : n)))),
    'renders a component outside the catalog': retouch((m) => withNodes(m, [...m.plan.nodes, { c: 'ss-marquee' } as never])),
    'forgets the unadapted heading': retouch((m) => withNodes(m, m.plan.nodes.filter((n) => n.text !== 'peer.couldNotAdapt'))),
    'shows more than the total allows': retouch((m) => ({ ...m, data: { ...m.data, more: [...m.data.more, 'x'.repeat(PEER_TOTAL_MAX_CHARS)] } })),
    'shows more options than the limit': retouch((m) => ({ ...m, data: { ...m.data, options: [...m.data.options, ...Array.from({ length: PEER_OPTIONS_MAX + 1 }, (_, i) => ({ id: `x${i}`, label: 'x', title: 'x', value: '' }))] } })),
    'invents text': retouch((m) => ({ ...m, data: { ...m.data, blocks: [...m.data.blocks, 'zzz'] } })),
    'loses the last piece of long text without listing it': retouch((m) => ({ ...m, data: { ...m.data, more: m.data.more.slice(0, -1) } })),
    'lists nothing for junk': (i, c) => ({ ...mapPeer(i, c), unadapted: [] }),
    'gives a different answer the second time': (() => {
      let n = 0;
      return (i, c) => ({ ...mapPeer(i, c), data: { ...mapPeer(i, c).data, name: `${(n += 1)}` } });
    })(),
    'throws on junk': (i, c) => (typeof i.presentation === 'number' || i.presentation === null ? (() => { throw new Error('x'); })() : mapPeer(i, c)),
  };
  for (const [name, mapper] of Object.entries(wrong)) {
    it(`catches a mapper that ${name}`, () => {
      expect(holds(mapper, 900, true).failed).toBe(true);
    }, 60_000);
  }
});
