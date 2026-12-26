// F-08, tab restore (flow.md §8): the session's events are kept through a FlowLog the page supplies, and a reloaded tab picks up where it was
// when that is safe. Personal values are not in the log (vault pointers only) and the vault is empty after a reload, so they are asked again.
import { describe, expect, it } from 'vitest';
import { openFlowStore, storageFlowLog, type KeyStore, type RestoreCheck } from '../../src/shell/flow-log';
import { createFlowStore } from '../../src/flow/store';
import { answer, enter, newStore, request, run, toGuestDetails, toReview } from '../flow/driver';
import { hotelGraph } from '../flow/hotel';
import { enterStay, makeSite, toGuest } from './fake-site';

const KEY = 'ss.flow.test';
const READS = new Set(['search_rooms', 'get_policies', 'get_room_details', 'quote_stay', 'find_booking']);
const check = (over: Partial<RestoreCheck> = {}): RestoreCheck => ({ reads: READS, hasVault: () => false, ...over });

function memory(): { store: KeyStore; map: Map<string, string> } {
  const map = new Map<string, string>();
  return { map, store: { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v), removeItem: (k) => void map.delete(k) } };
}

/** The store of a session that has asked for the rooms and nothing else (a read, so the flow can be picked up). */
function searched(): ReturnType<typeof newStore> {
  const store = newStore();
  answer(store, 'checkIn');
  enter(store, 'nights');
  answer(store, 'nights');
  enter(store, 'guests');
  answer(store, 'guests');
  enter(store, 'search');
  run(store, 'search_rooms');
  return store;
}

describe('storageFlowLog', () => {
  it('keeps the events under one key, and loads them back', () => {
    const { store, map } = memory();
    const log = storageFlowLog(store, KEY);
    const events = newStore().events();
    log.save(events);
    expect(JSON.parse(map.get(KEY) ?? 'null')).toEqual(events);
    expect(log.load()).toEqual(events);
    log.clear();
    expect(log.load()).toBeNull();
  });

  it('treats a damaged value as no log, and storage that throws as a log that is never there (private mode, quota)', () => {
    const { store, map } = memory();
    map.set(KEY, '{not json');
    expect(storageFlowLog(store, KEY).load()).toBeNull();
    const broken: KeyStore = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('full');
      },
      removeItem: () => {
        throw new Error('blocked');
      },
    };
    const log = storageFlowLog(broken, KEY);
    expect(log.load()).toBeNull();
    expect(() => log.save([])).not.toThrow();
    expect(() => log.clear()).not.toThrow();
  });
});

describe('openFlowStore', () => {
  it('without a log is a new store that is not restored', () => {
    const opened = openFlowStore(hotelGraph(), undefined, undefined, check());
    expect(opened.restored).toBe(false);
    expect(opened.store.state().applied).toBe(1);
  });

  it('saves every accepted event, and a second start picks the flow up where it was', () => {
    const { store, map } = memory();
    const first = openFlowStore(hotelGraph(), undefined, storageFlowLog(store, KEY), check());
    expect(first.restored).toBe(false);
    answer(first.store, 'checkIn');
    enter(first.store, 'nights');
    expect(JSON.parse(map.get(KEY) ?? '[]')).toHaveLength(first.store.events().length);

    const second = openFlowStore(hotelGraph(), undefined, storageFlowLog(store, KEY), check());
    expect(second.restored).toBe(true);
    expect(second.store.state()).toStrictEqual(first.store.state());
    answer(second.store, 'nights');
    expect(JSON.parse(map.get(KEY) ?? '[]')).toHaveLength(second.store.events().length); // and it goes on saving
  });

  it('picks up a flow that has only read, with its receipts', () => {
    const { store } = memory();
    const was = searched();
    storageFlowLog(store, KEY).save(was.events());
    const opened = openFlowStore(hotelGraph(), undefined, storageFlowLog(store, KEY), check());
    expect(opened.restored).toBe(true);
    expect(Object.keys(opened.store.state().receipts)).toContain('search_rooms');
  });

  it.each([
    ['a hold was made', (s: ReturnType<typeof newStore>) => toGuestDetails(s)],
    ['an action was in flight (R3: it cannot be told from one that ran)', (s: ReturnType<typeof newStore>) => {
      answer(s, 'checkIn');
      enter(s, 'nights');
      answer(s, 'nights');
      enter(s, 'guests');
      answer(s, 'guests');
      enter(s, 'search');
      request(s, 'search_rooms');
    }],
  ])('starts again from the top when %s, and the saved log is replaced', (_why, drive) => {
    const { store, map } = memory();
    const was = newStore();
    drive(was);
    storageFlowLog(store, KEY).save(was.events());
    const opened = openFlowStore(hotelGraph(), undefined, storageFlowLog(store, KEY), check());
    expect(opened.restored).toBe(false);
    expect(opened.store.state().applied).toBe(1);
    expect(JSON.parse(map.get(KEY) ?? '[]')).toHaveLength(1);
  });

  it('refuses a log the reducer refuses (damaged or tampered), and starts again', () => {
    const { store, map } = memory();
    const events = [...searched().events()].reverse();
    storageFlowLog(store, KEY).save(events);
    expect(openFlowStore(hotelGraph(), undefined, storageFlowLog(store, KEY), check()).restored).toBe(false);
    map.set(KEY, JSON.stringify({ not: 'an array' }));
    expect(openFlowStore(hotelGraph(), undefined, storageFlowLog(store, KEY), check()).restored).toBe(false);
  });

  it('asks for personal details again: with the vault empty the flow goes back to the step that asks, with the answers kept; with the value there it stays', () => {
    const everything = new Set(['search_rooms', 'get_policies', 'get_room_details', 'hold_room', 'quote_stay']); // only to reach the review without a hold test of its own
    const { store, map } = memory();
    const was = newStore();
    toReview(was);
    storageFlowLog(store, KEY).save(was.events());
    const text = map.get(KEY) ?? '';
    expect(text).toContain('$vault'); // the pointer is there
    expect(text).not.toMatch(/@|Asha/); // and nothing of the person is

    const gone = openFlowStore(hotelGraph(), undefined, storageFlowLog(store, KEY), check({ reads: everything, hasVault: () => false }));
    expect(gone.restored).toBe(true);
    expect(gone.store.state().step).toBe('guest_details');
    expect(Object.keys(gone.store.state().answers)).toEqual(expect.arrayContaining(['guestName', 'guestEmail']));

    storageFlowLog(store, KEY).save(was.events());
    const there = openFlowStore(hotelGraph(), undefined, storageFlowLog(store, KEY), check({ reads: everything, hasVault: () => true }));
    expect(there.store.state().step).toBe('review');
  });

  it('stops saving when the shell stops, and leaves what was saved', () => {
    const { store } = memory();
    const log = storageFlowLog(store, KEY);
    const opened = openFlowStore(hotelGraph(), undefined, log, check());
    const saved = opened.store.events().length;
    opened.detach();
    answer(opened.store, 'checkIn');
    expect(Array.isArray(log.load()) ? (log.load() as unknown[]).length : -1).toBe(saved);
    expect(createFlowStore(hotelGraph()).events().length).toBe(1); // control: a store alone keeps nothing
  });
});

describe('Site mode over a restored tab', () => {
  it('draws the step it was on, with the data its reads had returned, and asks for nothing twice', async () => {
    const { store } = memory();
    const first = await makeSite({ mode: 'lean', options: { flowLog: storageFlowLog(store, KEY) } });
    await enterStay(first);
    const step = first.at();
    expect(first.site.data.at('search_rooms.count')).toBe(2);
    first.site.stop();

    const again = await makeSite({ mode: 'lean', options: { flowLog: storageFlowLog(store, KEY) } });
    expect(again.at()).toBe(step);
    expect(again.site.data.at('search_rooms.count')).toBe(2); // read again, no event for it
    expect(again.surface.shown.length).toBeGreaterThan(0);
    expect(again.failures).toEqual([]);
    expect(again.engine.streamCalls).toEqual([]);
  });

  it('starts at the top after a hold, as a reload always did', async () => {
    const { store } = memory();
    const first = await makeSite({ mode: 'lean', options: { flowLog: storageFlowLog(store, KEY) } });
    await toGuest(first);
    expect(first.at()).not.toBe('dates');
    first.site.stop();

    const again = await makeSite({ mode: 'lean', options: { flowLog: storageFlowLog(store, KEY) } });
    expect(again.at()).toBe('dates');
  });
});
