// What the debug panel says of the screen on show (debug/screen-facts.ts; T-696): identifiers only, the gate's evidence read as unknown and checked.
import { describe, expect, it } from 'vitest';
import { screenFacts } from '../../src/debug/screen-facts';

const HASH = 'a'.repeat(64);
const CATALOG = 'b'.repeat(64);
const screen = (gate?: unknown) => ({ step: 'room_details', plan: { class: 'C3', source: 'shipped' }, ...(gate === undefined ? {} : { gate }) });

describe('screenFacts', () => {
  it('names the step, the class, the plan source and the hash', () => {
    expect(screenFacts(screen(), HASH)).toEqual({ step: 'room_details', classId: 'C3', planSource: 'shipped', planHash: HASH, via: null, catalogHash: null });
  });

  it('takes how the gate passed the screen and the catalog hash when the shell says them', () => {
    expect(screenFacts(screen({ via: 'signature', catalogHash: CATALOG, ts: '2027-01-01T00:00:00Z' }), HASH)).toMatchObject({ via: 'signature', catalogHash: CATALOG });
    expect(screenFacts(screen({ via: 'live', catalogHash: CATALOG }), HASH)).toMatchObject({ via: 'live', catalogHash: CATALOG });
  });

  it.each([null, 'x', 7, [], { via: 'none', catalogHash: 'not a hash' }, { via: 'signature', catalogHash: CATALOG.toUpperCase() }, { via: 'signature', catalogHash: 5 }])(
    'a gate that is not evidence (%j) says nothing: no via, no catalog hash',
    (gate) => {
      const f = screenFacts(screen(gate), HASH);
      expect(f.catalogHash).toBeNull();
      if (!(typeof gate === 'object' && gate !== null && 'via' in gate && gate.via === 'signature')) expect(f.via).toBeNull();
    },
  );

  it('a plan hash that is not a SHA-256 hex string is dropped, not shown', () => {
    expect(screenFacts(screen(), '<script>').planHash).toBe('');
  });

  it('holds nothing but those six identifiers: no plan, label, value or root', () => {
    const f = screenFacts({ ...screen(), plan: { class: 'C3', source: 'live', nodes: [{ label: 'Asha' }] }, root: {} } as never, HASH);
    expect(Object.keys(f).sort()).toEqual(['catalogHash', 'classId', 'planHash', 'planSource', 'step', 'via']);
    expect(JSON.stringify(f)).not.toContain('Asha');
  });
});
