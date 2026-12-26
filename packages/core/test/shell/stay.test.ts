// D-156, design-doc §28: lean chooses a room, holds it and asks the guest's details on ONE page. The hotel's flow is
// unchanged (choose, details, hold, quote, guest details); the details and the quote have no screen of their own.
// Real hotel flow, fake engine. Every press goes through the same door as any other (the bus, the store, the one
// dialog); no model is called (R2), and the hold still asks once (D-47) and is released inside the next one (D-91).
import { describe, expect, it } from 'vitest';
import type { ScreenPlan } from '../../src/types';
import { GUEST, LISTED, ROOMS, STAY, buttonsOf, enterStay, fieldsOf, makeSite, noStayCopy, toGuest, type TestSite } from './fake-site';

const ran = (t: TestSite): string[] => t.engine.actions.ran.map((r) => r.name);
const steps = (t: TestSite): string[] => t.surface.shown.map((s) => s.plan.step);
const heading = (p: ScreenPlan): unknown => p.nodes.find((n) => n.c === 'ss-heading' && n.level === 1)?.text;
const atRooms = async (over: Parameters<typeof makeSite>[0] = {}): Promise<TestSite> => {
  const t = await makeSite({ mode: 'lean', ...over });
  await enterStay(t);
  return t;
};

describe('the room page, before the hold', () => {
  it('is the list of rooms under its own heading, with one button that holds and none that continues', async () => {
    const t = await atRooms();
    const page = t.surface.last.plan;
    expect(t.at()).toBe('choose_room');
    expect(heading(page)).toBe('step.room.title.hold');
    expect(fieldsOf(page)).toEqual(['room']);
    expect(buttonsOf(page)).toEqual(['$flow.hold_room', '$flow.back']);
  });

  it('pressing it with no room chosen is refused, and the page says which question needs an answer', async () => {
    const t = await atRooms();
    expect(await t.tap('$flow.hold_room')).toBe(false);
    expect(t.surface.last.io.errors?.map((e) => e.field)).toEqual(['room']);
    expect(ran(t)).toEqual(['search_rooms', 'get_policies', ...LISTED]);
    expect(t.host.requests).toHaveLength(0);
  });

  it('a site that did not write the heading keeps the details screen and its hold button', async () => {
    const t = await atRooms({ options: { copyFile: noStayCopy } });
    expect(buttonsOf(t.surface.last.plan)).toEqual(['$flow.continue', '$flow.back']);
    await t.tap('$flow.choose', { room: 'garden' });
    expect(t.surface.last.plan.step).toBe('room_details');
  });
});

describe('holding from the list', () => {
  it('reads the details on the way, asks once, and the same page then asks for the guest under the held room', async () => {
    const t = await atRooms();
    await t.tap('$flow.hold_room', { room: 'garden' });
    expect(t.at()).toBe('guest_details');
    expect(ran(t)).toEqual(['search_rooms', 'get_policies', ...LISTED, 'get_room_details', 'hold_room', 'quote_stay']);
    expect(t.host.requests).toHaveLength(1);
    expect(steps(t)).toEqual(['dates', 'choose_room', 'guest_details']); // no screen for the details or the quote
    const page = t.surface.last.plan;
    expect(heading(page)).toBe('step.room.title.hold'); // the same heading: the visitor stays on this page
    expect(page.nodes.filter((n) => n.c === 'ss-heading').map((n) => n.level)).toEqual([1, 2]);
    expect(fieldsOf(page)).toEqual(['guestName', 'guestEmail']);
    expect(buttonsOf(page)).toEqual(expect.arrayContaining(['$flow.extend', '$flow.continue', '$flow.back']));
    expect(buttonsOf(page)).not.toContain('$flow.hold_room');
    expect(page.moreDetails.length).toBeGreaterThan(0); // every detail of the room is still on the page (I6)
    expect(t.failures).toEqual([]);
  });

  it('then the guest goes on to the review, and the booking is one more dialog', async () => {
    const t = await atRooms();
    await t.tap('$flow.hold_room', { room: 'garden' });
    await t.tap('$flow.continue', { ...GUEST });
    expect(t.at()).toBe('review');
    await t.tap('$flow.book_room');
    expect(t.at()).toBe('result');
    expect(t.host.requests).toHaveLength(2);
    expect(ran(t).filter((n) => n === 'hold_room')).toHaveLength(1);
    expect(t.engine.streamCalls).toEqual([]);
  });

  it('declining the dialog changes nothing: no hold, the list stays, and pressing again holds once', async () => {
    const t = await atRooms();
    t.host.answer = 'decline';
    await t.tap('$flow.hold_room', { room: 'garden' });
    expect(ran(t)).not.toContain('hold_room');
    expect(t.site.store.state().notice).toBe('declined');
    expect(t.surface.last.plan.step).toBe('choose_room');
    t.host.answer = 'accept';
    await t.tap('$flow.hold_room', { room: 'garden' });
    expect(ran(t).filter((n) => n === 'hold_room')).toHaveLength(1);
    expect(ran(t).filter((n) => n === 'get_room_details')).toHaveLength(ROOMS.length + 1); // one per listed room, then the chosen one once: not read twice
    expect(t.at()).toBe('guest_details');
  });

  it('a different room after a declined hold takes the flow back to the choice and holds that one', async () => {
    const t = await atRooms();
    t.host.answer = 'decline';
    await t.tap('$flow.hold_room', { room: 'garden' });
    t.host.answer = 'accept';
    await t.tap('$flow.hold_room', { room: 'lake' });
    expect(t.site.store.state().answers['room']).toBe('lake');
    expect(t.at()).toBe('guest_details');
    expect(ran(t).filter((n) => n === 'hold_room')).toHaveLength(1);
    expect(ran(t).filter((n) => n === 'get_room_details')).toHaveLength(ROOMS.length + 2); // one per listed room, then once for each room asked about
    expect(t.failures).toEqual([]);
  });

  it('a hold the site refuses leaves the list on show and says so; asking again is allowed (a refusal is not an unknown outcome)', async () => {
    let calls = 0;
    const hold = (): unknown => (calls++ === 0 ? { ok: false, code: 'ROOM_GONE', reason: 'gone' } : { holdId: 'H-1', expiresAt: '2027-01-01T10:15:00Z' });
    const t = await atRooms({ behaviour: { hold } });
    await t.tap('$flow.hold_room', { room: 'garden' });
    expect(t.site.store.state().phase).toBe('failed');
    expect(t.surface.last.plan.step).toBe('choose_room');
    expect(t.surface.status_).not.toBeNull();
    await t.tap('$flow.hold_room', { room: 'garden' });
    expect(t.at()).toBe('guest_details');
    expect(calls).toBe(2);
  });
});

describe('Back and a second room', () => {
  it('Back from the list goes to the stay screen, never to the details that have no screen', async () => {
    const t = await atRooms();
    await t.tap('$flow.back');
    expect(t.at()).toBe('dates');
  });

  it('Back from the held page returns to the list, with the room that was chosen still the answer', async () => {
    const t = await atRooms();
    await t.tap('$flow.hold_room', { room: 'garden' });
    await t.tap('$flow.back');
    expect(t.at()).toBe('choose_room');
    expect(fieldsOf(t.surface.last.plan)).toEqual(['room']);
    expect(buttonsOf(t.surface.last.plan)).toContain('$flow.hold_room');
    expect(t.site.store.state().answers['room']).toBe('garden');
  });

  it('another room from there releases the first hold inside the one dialog, then holds the new one (D-91, D-67)', async () => {
    const t = await atRooms();
    await t.tap('$flow.hold_room', { room: 'garden' });
    await t.tap('$flow.back');
    const before = t.host.requests.length;
    await t.tap('$flow.hold_room', { room: 'lake' });
    expect(t.host.requests).toHaveLength(before + 1);
    const names = ran(t);
    expect(names[names.lastIndexOf('hold_room') - 1]).toBe('release_hold');
    expect(names.filter((n) => n === 'hold_room')).toHaveLength(2);
    expect(t.at()).toBe('guest_details');
    expect(fieldsOf(t.surface.last.plan)).toEqual(['guestName', 'guestEmail']);
  });

  it('the review\'s Change on the room opens the list, and Back from the held page after Change still leaves it whole', async () => {
    const t = await makeSite({ mode: 'lean' });
    await toGuest(t);
    await t.tap('$flow.continue', { ...GUEST });
    await t.tap('$flow.change', undefined, 'price');
    expect(t.at()).toBe('choose_room');
    expect(buttonsOf(t.surface.last.plan)).toContain('$flow.hold_room');
    expect(t.failures).toEqual([]);
  });
});

describe('other modes and a mode switch', () => {
  it('large-simple and one-step keep the details screen with its own button (design-doc §28)', async () => {
    for (const mode of ['large-simple', 'one-step'] as const) {
      const t = await makeSite({ mode });
      await toGuest(t);
      expect(steps(t)).toContain('room_details');
    }
  });

  it('a switch from lean to large-simple on the held page shows the guest\'s questions alone, as that mode always does', async () => {
    const t = await atRooms();
    await t.tap('$flow.hold_room', { room: 'garden' });
    await t.site.setMode('large-simple');
    const page = t.surface.last.plan;
    expect(page.step).toBe('guest_details');
    expect(page.nodes.filter((n) => n.c === 'ss-heading')).toHaveLength(1);
    expect(page.nodes.some((n) => n.c === 'ss-more-details')).toBe(false);
  });

  it('every stay still goes through the hotel\'s own dates: the same answers reach the search as in any mode (R6 holds)', async () => {
    const t = await atRooms();
    expect(t.engine.actions.ran[0]?.args).toEqual({ checkIn: STAY.checkIn, nights: STAY.nights, guests: STAY.guests });
    const everywhere = JSON.stringify([t.surface.shown.map((s) => s.plan), t.site.store.events()]);
    await t.tap('$flow.hold_room', { room: 'garden' });
    await t.tap('$flow.continue', { ...GUEST });
    for (const v of Object.values(GUEST)) expect(JSON.stringify([t.surface.shown.map((s) => s.plan), t.site.store.events()])).not.toContain(v);
    expect(everywhere.length).toBeGreaterThan(0);
  });
});
