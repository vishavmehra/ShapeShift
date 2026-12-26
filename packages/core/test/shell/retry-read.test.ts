// A read that failed can be asked again (R3 dedupes only a write that may have happened). The step shows no
// screen of its own, so the visitor presses the button of the screen still shown: "Show rooms", "Hold this room".
import { describe, expect, it } from 'vitest';
import { ROOMS, STAY, makeSite, noStayCopy, type TestSite } from './fake-site';

const ran = (t: TestSite, name: string): number => t.engine.actions.ran.filter((r) => r.name === name).length;
const down = (): never => {
  throw new Error('site down');
};
/** A behaviour that fails until `up()` is called. */
function flaky<T>(good: () => T): { run: () => T; up: () => void } {
  let ok = false;
  return { run: () => (ok ? good() : down()), up: () => void (ok = true) };
}

async function toRoomDetails(t: TestSite): Promise<void> {
  await t.tap('$flow.continue', { checkIn: STAY.checkIn, nights: STAY.nights, guests: STAY.guests });
  await t.tap('$flow.choose', { room: 'garden' });
}

describe('retrying a failed read', () => {
  it('"Show rooms" again runs the room search again, and the rooms are shown', async () => {
    const search = flaky(() => ({ count: ROOMS.length, rooms: ROOMS }));
    const t = await makeSite({ behaviour: { search: search.run } });
    await t.tap('$flow.continue', { checkIn: STAY.checkIn, nights: STAY.nights, guests: STAY.guests });
    expect(ran(t, 'search_rooms')).toBe(1);
    expect(t.site.store.state().phase).toBe('failed');
    search.up();
    await t.tap('$flow.continue', { guests: STAY.guests }); // the guests screen is still the one shown
    expect(ran(t, 'search_rooms')).toBe(2);
    expect(t.at()).toBe('choose_room');
    expect(t.failures).toEqual([]);
  });

  it('"Hold this room" again after a failed quote reads the quote again: the hold stands, so no second hold and no second dialog', async () => {
    const quote = flaky(() => ({ roomCost: 5400, cleaningFee: 300, total: 5700, currency: 'INR', nights: 2, checkIn: STAY.checkIn, guests: 2 }));
    const t = await makeSite({ behaviour: { quote: quote.run }, options: { copyFile: noStayCopy } }); // the details screen holds (a site without the lean room page)
    await toRoomDetails(t);
    await t.tap('$flow.hold_room');
    expect(t.at()).toBe('quote');
    expect(t.site.store.state().phase).toBe('failed');
    expect(t.host.requests).toHaveLength(1);
    quote.up();
    await t.tap('$flow.hold_room'); // the room's screen is still the one shown
    expect(t.host.requests).toHaveLength(1);
    expect(ran(t, 'hold_room')).toBe(1);
    expect(ran(t, 'quote_stay')).toBe(2);
    expect(t.at()).toBe('guest_details');
    expect(t.failures).toEqual([]);
  });

  it('Back, then "Hold this room" after a failed quote leads on to the guest details', async () => {
    const quote = flaky(() => ({ roomCost: 5400, cleaningFee: 300, total: 5700, currency: 'INR', nights: 2, checkIn: STAY.checkIn, guests: 2 }));
    const t = await makeSite({ behaviour: { quote: quote.run }, options: { copyFile: noStayCopy } }); // the details screen holds (a site without the lean room page)
    await toRoomDetails(t);
    await t.tap('$flow.hold_room');
    expect(t.at()).toBe('quote');
    quote.up();
    await t.tap('$flow.back');
    expect(t.at()).toBe('room_details');
    await t.tap('$flow.hold_room');
    expect(t.host.requests).toHaveLength(2);
    expect(t.at()).toBe('guest_details');
    expect(t.failures).toEqual([]);
  });
});
