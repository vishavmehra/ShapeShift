// T-742 (design-doc §18 "Empty"), end to end in Site mode on the fake engine: a search with no free room shows the site's empty
// screen; one tap on a nearest day goes back to the question with that day, keeps the other answers, runs the search again and
// shows the rooms, with no screen drawn on the way and no model called (R2). Hotel flow, spec and copy as shipped, with the
// site half's two additions laid over them (test/flow/empty-fixtures.ts).
import { describe, expect, it } from 'vitest';
import { actionsWith, specWithEmpty, specWithoutEmpty } from '../flow/empty-fixtures';
import { ROOMS, enterStay, makeSite, type TestSite } from './fake-site';
import type { Mode } from '../../src/shell/modes';

const FULL = '2027-02-01'; // the day the fake site has no room on
const NEAR = [{ checkIn: '2027-01-30' }, { checkIn: '2027-02-03' }];
const MODES: readonly Mode[] = ['lean', 'large-simple', 'one-step'];

async function emptySite(mode: Mode): Promise<{ t: TestSite; searches: Record<string, unknown>[] }> {
  const searches: Record<string, unknown>[] = [];
  const file = Object.fromEntries(Object.entries(specWithEmpty()).filter(([k]) => k !== 'teachBack')); // one-step then goes straight from Book to the dialog
  const t = await makeSite({
    mode,
    behaviour: {
      search: (args) => {
        searches.push(args);
        return args['checkIn'] === FULL ? { count: 0, rooms: [], nearestDates: NEAR } : { count: ROOMS.length, rooms: ROOMS, nearestDates: [] };
      },
    },
    options: { contracts: actionsWith(), spec: file as never },
  });
  await enterStay(t, { checkIn: FULL, nights: 2, guests: 2 });
  return { t, searches };
}

const listOf = (t: TestSite) => t.surface.last.plan.nodes.find((n) => n.c === 'ss-choice-list');

describe('an empty search, in every mode', () => {
  for (const mode of MODES) {
    it(`${mode}: the empty screen is shown, with the alternatives as one-tap choices`, async () => {
      const { t } = await emptySite(mode);
      expect(t.failures).toEqual([]);
      expect(t.at()).toBe('choose_room');
      const plan = t.surface.last.plan;
      expect(plan.nodes[0]).toMatchObject({ c: 'ss-heading', text: 'rooms.none.title' });
      expect(listOf(t)).toMatchObject({ mode: 'immediate', bind: { action: '$flow.alternative', field: 'checkIn' }, items_from: '$data.search_rooms.nearestDates' });
      expect(plan.nodes.some((n) => n.items_from === '$data.search_rooms.rooms')).toBe(false); // no room is offered that is not free
      expect(t.engine.streamCalls).toEqual([]);
    });

    it(`${mode}: one tap on a day goes back to the question, searches again with the same nights and guests, and shows the rooms`, async () => {
      const { t, searches } = await emptySite(mode);
      const drawn = t.surface.shown.length;
      const events = t.site.store.events().length;
      expect(await t.tap('$flow.alternative', { checkIn: '2027-02-03' })).toBe(true);
      expect(t.failures).toEqual([]);
      expect(searches.at(-1)).toEqual({ checkIn: '2027-02-03', nights: 2, guests: 2 });
      expect(t.at()).toBe('choose_room');
      // One new screen, the rooms: nothing was drawn for the question or the steps passed through.
      expect(t.surface.shown.length).toBe(drawn + 1);
      expect(t.surface.last.plan.nodes.some((n) => n.items_from === '$data.search_rooms.rooms')).toBe(true);
      const s = t.site.store.state();
      expect(s.answers['checkIn']).toBe('2027-02-03');
      expect(s.answers['nights']).toBe(2);
      expect(s.answers['guests']).toBe(2);
      expect(s.answers['room']).toBeUndefined();
      // The log reads as the visitor going back, answering and moving on, then the read again.
      const types = t.site.store.events().slice(events).map((e) => e.type);
      expect(types[0]).toBe('AlternativeChosen');
      expect(types.slice(1, 4)).toEqual(['StepEntered', 'StepEntered', 'StepEntered']);
      expect(t.engine.streamCalls).toEqual([]);
    });
  }

  it('Back from the empty screen is the ordinary way back, and the tap on a day is refused where the page is not an empty choice', async () => {
    const { t, searches } = await emptySite('large-simple');
    expect(await t.tap('$flow.alternative', { checkIn: '2027-02-03', nights: 3 })).toBe(false); // one field only
    expect(await t.tap('$flow.alternative', { guestName: 'Asha' })).toBe(false); // a personal field is never answered this way
    expect(searches).toHaveLength(1);
    expect(await t.tap('$flow.back')).toBe(true);
    expect(t.at()).toBe('guests');
    expect(await t.tap('$flow.alternative', { checkIn: '2027-02-03' })).toBe(false); // not a choice any more
  });

  it('a site that wrote no empty entry keeps the ordinary screen (nothing to choose, Back)', async () => {
    const file = Object.fromEntries(Object.entries(specWithoutEmpty()).filter(([k]) => k !== 'teachBack'));
    const t = await makeSite({ mode: 'large-simple', behaviour: { search: () => ({ count: 0, rooms: [] }) }, options: { spec: file as never } });
    await enterStay(t, { checkIn: FULL, nights: 2, guests: 2 });
    expect(t.at()).toBe('choose_room');
    expect(listOf(t)).toBeUndefined();
    expect(t.surface.last.plan.nodes.some((n) => n.items_from === '$data.search_rooms.rooms')).toBe(true);
  });
});
