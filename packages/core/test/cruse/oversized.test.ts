// T-469 (audit.md RT-09 "Oversized peer table (10k rows): paginated; no freeze"; api-contracts §10H, D-149, D-150).
// A peer can send as much as it likes. The mapper does not page a table: it lists the table as "not adapted" and shows none of
// it, and everything it does read is cut at a fixed total (PEER_TOTAL_MAX_CHARS) and a fixed option count (PEER_OPTIONS_MAX), the
// rest listed under "Some parts that did not fit". So the answer to "paginated, no freeze" is: nothing past the cap is built, and the
// cost of ten thousand rows is the cost of the rows the mapper looks at, not of the rows sent. Pure functions: no browser.
import { describe, expect, it } from 'vitest';
import { PEER_OPTIONS_MAX, PEER_TOTAL_MAX_CHARS } from '../../src/config/thresholds';
import { mapPeer } from '../../src/cruse/mapper';
import type { MappedPeer } from '../../src/cruse/types';
import { CTX, input } from './oracle';

const ROWS = 10_000;
/** The same bound the option test uses (a thousand options): a freeze would be seconds, a cap is not. */
const FAST_MS = 1000;

const map = (...components: unknown[]): MappedPeer => mapPeer(input({ version: 1, components }), CTX);
/** Characters of peer text the mapped screen holds: the blocks, the rest, and the option labels. */
const shown = (m: MappedPeer): number =>
  [...m.data.blocks, ...m.data.more, ...m.data.options.map((o) => o.label)].reduce((sum, t) => sum + t.length, 0);
const timed = <T>(run: () => T): { value: T; ms: number } => {
  const t0 = Date.now();
  const value = run();
  return { value, ms: Date.now() - t0 };
};

describe('an oversized peer table (RT-09)', () => {
  const table = {
    kind: 'table',
    columns: ['room', 'night', 'price', 'beds', 'view', 'note'],
    rows: Array.from({ length: ROWS }, (_, i) => [`ROOM-${i}`, `N${i}`, i * 3, 2, 'sea', `NOTE-${i}`]),
  };

  it('is listed as not adapted; no cell of it reaches the screen; it costs next to nothing', () => {
    const { value: m, ms } = timed(() => map(table));
    expect(m.unadapted).toEqual(['table']);
    expect(shown(m)).toBe(0);
    expect(JSON.stringify(m)).not.toMatch(/ROOM-|NOTE-/u);
    expect(ms, 'ten thousand rows must not be walked').toBeLessThan(FAST_MS);
  });

  it('does not take the rest of the answer with it: a report after the table is still shown', () => {
    const m = map(table, { kind: 'report', markdown: 'Breakfast is from seven.' });
    expect(m.unadapted).toEqual(['table']);
    expect(m.data.blocks).toEqual(['Breakfast is from seven.']);
  });
});

describe('ten thousand of anything the mapper does read is cut at the cap, not built', () => {
  it('a report of ten thousand lines: at most PEER_TOTAL_MAX_CHARS of it, the rest listed', () => {
    const markdown = Array.from({ length: ROWS }, (_, i) => `Line ${i}: the room has a view.`).join('\n');
    const { value: m, ms } = timed(() => map({ kind: 'report', markdown }));
    expect(shown(m)).toBeLessThanOrEqual(PEER_TOTAL_MAX_CHARS);
    expect(shown(m)).toBeGreaterThan(0);
    expect(m.unadapted).toContain('part');
    expect(m.data.blocks[0]).toContain('Line 0:'); // the screen is a prefix of what was sent
    expect(JSON.stringify(m)).not.toContain(`Line ${ROWS - 1}:`);
    expect(ms).toBeLessThan(FAST_MS);
  });

  it('an info card of ten thousand fields: at most PEER_TOTAL_MAX_CHARS of it, the rest listed', () => {
    const fields = Object.fromEntries(Array.from({ length: ROWS }, (_, i) => [`field${i}`, `value ${i} of the stay`]));
    const { value: m, ms } = timed(() => map({ kind: 'info', fields }));
    expect(shown(m)).toBeLessThanOrEqual(PEER_TOTAL_MAX_CHARS);
    expect(m.unadapted).toContain('part');
    expect(ms).toBeLessThan(FAST_MS);
  });

  it('a choice of ten thousand rooms: the first PEER_OPTIONS_MAX with their own positions, the rest listed', () => {
    const options = Array.from({ length: ROWS }, (_, i) => ({ title: `Room ${i}`, subtitle: 'sea view' }));
    const { value: m, ms } = timed(() => map({ kind: 'choice', id: 'rooms', options }));
    expect(m.data.options).toHaveLength(PEER_OPTIONS_MAX);
    expect(m.data.options.at(-1)?.id).toBe(String(PEER_OPTIONS_MAX - 1));
    expect(m.unadapted).toEqual(['part']);
    expect(shown(m)).toBeLessThanOrEqual(PEER_TOTAL_MAX_CHARS);
    expect(ms).toBeLessThan(FAST_MS);
  });

  it('many components at once: the total is for the whole screen, not for each component', () => {
    const many = Array.from({ length: 200 }, (_, i) => ({ kind: 'report', markdown: `Part ${i}. ${'word '.repeat(400)}` }));
    const m = map(...many);
    expect(shown(m)).toBeLessThanOrEqual(PEER_TOTAL_MAX_CHARS);
    expect(m.unadapted).toContain('part');
  });
});
