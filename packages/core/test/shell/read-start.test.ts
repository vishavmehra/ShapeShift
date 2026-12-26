// A flow that STARTS on a read (the listing's trips flow) is not drawn as a screen: the read runs,
// and no screen is built for it. No fail-open, no early draw.
import { describe, expect, it } from 'vitest';
import { hotelJson } from '../flow/hotel';
import { makeSite, specFile } from './fake-site';

/** The hotel flow from its `search` read on: the flow starts on a read. */
const startsOnRead = (() => {
  const graph = structuredClone(hotelJson) as unknown as { steps: { id: string }[] };
  const skip = new Set(['dates', 'nights', 'guests']); // the read starts the flow, so nothing leads into these
  graph.steps = graph.steps.filter((s) => !skip.has(s.id));
  return graph;
})();

/** The spec without what pointed at the three steps that are gone. */
const specWithout = (() => {
  const spec = structuredClone(specFile) as unknown as { hints: Record<string, string>; submit: Record<string, string>; review: Record<string, { step: string }[]>; choices: { room: Record<string, unknown> } };
  delete spec.hints['checkIn'];
  delete spec.submit['guests'];
  delete spec.choices.room['empty']; // its alternatives answer checkIn, which no step asks now
  spec.review['review'] = (spec.review['review'] ?? []).filter((g) => !['dates', 'nights', 'guests'].includes(g.step));
  return spec;
})();

describe('a flow that starts on a read', () => {
  it('does not fail open, and draws nothing for the read', async () => {
    const t = await makeSite({ options: { flows: startsOnRead as never, spec: specWithout as never } });
    expect(t.at()).toBe('search'); // the flow is on the read, which has no screen of its own
    expect(t.failures).toEqual([]); // before the fix: VALIDATION, and the original page
    expect(t.surface.shown).toHaveLength(0);
    expect(t.engine.streamCalls).toHaveLength(0);
  });
});
