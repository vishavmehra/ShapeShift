// The gate blocker: the real hotel's choose_room step, from the real flow, contracts, copy tables and site
// spec, in the gate's three modes, through the solver and every invariant (I1 to I8). Lean shows a list, and a
// list row reads the site's one sentence (`choices.room.row`, D-125) with every item field I6 needs.
import { describe, expect, it } from 'vitest';
import { renderPlan } from '../../src/compile/render';
import type { Tree } from '../../src/compile/render';
import { createDataStore } from '../../src/data/store';
import { initialState } from '../../src/flow/state';
import { deriveFor } from '../../src/shell/modes';
import type { Mode } from '../../src/shell/modes';
import { glossary } from '../text/glossary';
import { hotelGraph } from './hotel';
import { copy, screensFor } from './real-hotel';

const screens = screensFor(800);
const MODES: readonly Mode[] = ['lean', 'large-simple', 'one-step'];
const fresh = initialState(hotelGraph());

describe('choose_room on the real hotel, in every mode', () => {
  for (const mode of MODES) {
    it(`${mode}: solver and every invariant accept it, and no item field is dropped`, async () => {
      const step = hotelGraph().steps.find((s) => s.id === 'choose_room');
      if (step === undefined) throw new Error('the hotel flow has no choose_room');
      const r = await screens(step, deriveFor(mode), fresh);
      expect(r.ok ? [] : r.errors.map((e) => e.detail)).toEqual([]);
    });
  }
});

describe('what a lean visitor reads', () => {
  it('each room is one row with its name, price and guests, and the choice stores the id', async () => {
    const step = hotelGraph().steps.find((s) => s.id === 'choose_room');
    if (step === undefined) throw new Error('no choose_room');
    const r = await screens(step, deriveFor('lean'), fresh);
    if (!r.ok) throw new Error(r.errors.map((e) => e.detail).join('; '));
    const data = createDataStore();
    data.put('search_rooms', { count: 2, rooms: [{ id: 'garden', name: 'Garden room', pricePerNight: 2700, maxGuests: 2 }, { id: 'lake', name: 'Lake room', pricePerNight: 3600, maxGuests: 3 }] });
    const drawn = renderPlan(r.pages[0] as never, { copy, glossary, locale: 'en-IN', data, currencyOf: (leaf) => (leaf === 'pricePerNight' ? 'INR' : undefined) });
    if (!drawn.ok) throw new Error(drawn.errors.map((e) => e.detail).join('; '));
    const all = (t: Tree): Tree[] => [t, ...(t.children ?? []).flatMap(all)];
    const list = all(drawn.value).find((t) => t.tag === 'ss-choice-list');
    const items = (list?.props?.['items'] ?? []) as { value: string; label: string }[];
    expect(items.map((i) => i.value)).toEqual(['garden', 'lake']);
    expect(items.map((i) => i.label)).toEqual([expect.stringMatching(/^Garden room, .*2,700.* a night, sleeps up to 2$/), expect.stringMatching(/^Lake room, .*3,600.* a night, sleeps up to 3$/)]);
  });
});
