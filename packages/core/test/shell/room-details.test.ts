// D-156, design-doc §28 "room_details: Expandable in list": before the lean room list is drawn, the shell reads each
// listed room's details and joins them into the search result, so each row can show "More about this room". Real hotel
// flow and spec, fake engine. READS ONLY, no model (R2), no dialog, no FlowEvent of its own (R3); the wait is bounded by
// SLOW_NOTICE_MS; a read that fails costs that one row its disclosure and nothing else; a site that did not write
// `details` reads nothing ahead of the visitor.
import { describe, expect, it } from 'vitest';
import { SLOW_NOTICE_MS } from '../../src/config/thresholds';
import { LISTED, ROOMS, enterStay, makeSite, specFile, type TestSite } from './fake-site';

type Details = (a: Record<string, unknown>) => unknown;
const facts = (id: unknown) => ({ id, name: `${String(id)} room`, floor: 1, stepFree: true, shower: null, breakfast: 'included', cancellationTerm: 'free', cleaningFee: 300, accessibility: ['Step-free entrance'] });
const own: Details = (a) => facts(a['room']);
const listed = (t: TestSite): { id: string; details?: unknown }[] => (t.site.data.get('search_rooms') as { rooms: { id: string; details?: unknown }[] }).rooms;
const reads = (t: TestSite) => t.engine.actions.ran.filter((r) => r.name === 'get_room_details');
const withoutDetails = (() => {
  const { choices, ...rest } = specFile as unknown as { choices: { room: Record<string, unknown> } } & Record<string, unknown>;
  const room = Object.fromEntries(Object.entries(choices.room).filter(([k]) => k !== 'details'));
  return { ...rest, choices: { ...choices, room } } as unknown as typeof specFile;
})();
const atRooms = async (over: Parameters<typeof makeSite>[0] = {}): Promise<TestSite> => {
  const t = await makeSite({ mode: 'lean', ...over });
  await enterStay(t);
  return t;
};

describe('the details of each listed room, read before the list is drawn', () => {
  it('runs one read per room with the room as its only argument, and joins each answer to its room', async () => {
    const t = await atRooms({ behaviour: { details: own } });
    expect(t.at()).toBe('choose_room');
    expect(reads(t).map((r) => r.args)).toEqual(ROOMS.map((r) => ({ room: r.id })));
    expect(t.engine.actions.ran.map((r) => r.name)).toEqual(['search_rooms', 'get_policies', ...LISTED]);
    expect(listed(t).map((r) => r.details)).toEqual(ROOMS.map((r) => facts(r.id)));
    expect(listed(t).map((r) => r.id)).toEqual(ROOMS.map((r) => r.id)); // the rooms themselves are untouched
  });

  it('draws the plan with the disclosure as copy keys and $item values only (I4)', async () => {
    const t = await atRooms({ behaviour: { details: own } });
    const list = t.surface.last.plan.nodes.find((n) => n.c === 'ss-choice-list');
    const item = list?.item as { details?: { text: string; lines: string[] } } | undefined;
    expect(item?.details?.text).toBe('step.room.details');
    expect(item?.details?.lines).toEqual(['$item.breakfast', 'step.details.floor', 'room.fact.cleaning', '$item.cancellationTerm', '$item.accessibility']);
    expect(t.failures).toEqual([]);
  });

  it('asks no model, shows no dialog and adds no flow event of its own', async () => {
    const t = await atRooms({ behaviour: { details: own } });
    const plain = await atRooms({ behaviour: { details: own }, options: { spec: withoutDetails } });
    expect(t.engine.streamCalls).toEqual([]);
    expect(t.host.requests).toHaveLength(0);
    expect(t.site.store.events().map((e) => e.type)).toEqual(plain.site.store.events().map((e) => e.type));
    expect(t.site.store.events().some((e) => e.type === 'ActionRequested' && e.action === 'get_room_details')).toBe(false);
  });

  it('a redrawn list does not read them again, and the chosen room is read once more on the way to the hold', async () => {
    const t = await atRooms({ behaviour: { details: own } });
    expect(await t.tap('$flow.hold_room')).toBe(false); // refused: no room chosen, the page is built again
    expect(reads(t)).toHaveLength(ROOMS.length);
    await t.tap('$flow.hold_room', { room: 'garden' });
    expect(reads(t)).toHaveLength(ROOMS.length + 1);
    expect(t.at()).toBe('guest_details');
  });

  it('a site that did not write the disclosure reads nothing ahead of the visitor', async () => {
    const t = await atRooms({ options: { spec: withoutDetails } });
    expect(t.engine.actions.ran.map((r) => r.name)).toEqual(['search_rooms', 'get_policies']);
    expect(listed(t).every((r) => r.details === undefined)).toBe(true);
  });

  it('a room whose read is refused simply has no disclosure; the others keep theirs and the list works', async () => {
    const refuse: Details = (a) => (a['room'] === 'lake' ? { ok: false, code: 'GONE', reason: 'gone' } : facts(a['room']));
    const t = await atRooms({ behaviour: { details: refuse } });
    expect(listed(t).map((r) => r.details !== undefined)).toEqual([true, false]);
    expect(t.at()).toBe('choose_room');
    await t.tap('$flow.hold_room', { room: 'garden' });
    expect(t.at()).toBe('guest_details');
    expect(t.failures).toEqual([]);
  });

  it('a room whose read throws is the same: no disclosure, no failure of the flow', async () => {
    const boom: Details = (a) => {
      if (a['room'] === 'garden') throw new Error('down');
      return facts(a['room']);
    };
    const t = await atRooms({ behaviour: { details: boom } });
    expect(listed(t).map((r) => r.details !== undefined)).toEqual([false, true]);
    expect(t.at()).toBe('choose_room');
    expect(t.failures).toEqual([]);
  });

  it('does not wait past SLOW_NOTICE_MS: the list is drawn without them and the late answer is dropped', async () => {
    const late = SLOW_NOTICE_MS + 300;
    const slow: Details = (a) => (a['room'] === 'garden' ? new Promise((resolve) => setTimeout(() => resolve(facts('garden')), late)) : facts(a['room']));
    const started = Date.now();
    const t = await atRooms({ behaviour: { details: slow } });
    expect(Date.now() - started).toBeLessThan(late + 600); // the page did not wait for the slow read
    expect(t.at()).toBe('choose_room');
    expect(listed(t).every((r) => r.details === undefined)).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, late + 300)); // the slow read finishes: nothing is joined late
    expect(listed(t).every((r) => r.details === undefined)).toBe(true);
    expect(t.failures).toEqual([]);
  }, 20_000);
});
