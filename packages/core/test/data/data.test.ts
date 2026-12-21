import { describe, expect, it, vi } from 'vitest';
import { createDataStore } from '../../src/data/store';
import { teeActions } from '../../src/data/tee';
import type { JsonValue } from '../../src/types';

describe('DataStore', () => {
  it('keeps the latest output per action and reads by path', () => {
    const d = createDataStore();
    d.put('search_rooms', { count: 2, rooms: [{ id: 'garden', pricePerNight: 4200 }, { id: 'seaview', pricePerNight: 5800 }] });
    expect(d.get('search_rooms')).toMatchObject({ count: 2 });
    expect(d.at('search_rooms.count')).toBe(2);
    expect(d.at('search_rooms.rooms.1.id')).toBe('seaview');
    expect(d.at('search_rooms.rooms.9.id')).toBeUndefined();
    expect(d.at('nope.x')).toBeUndefined();
    d.put('search_rooms', { count: 0, rooms: [] });
    expect(d.at('search_rooms.count')).toBe(0);
  });

  it('copies on the way in, so later mutation cannot change it', () => {
    const d = createDataStore();
    const out = { holdId: 'H-1', nested: { n: 1 } };
    d.put('hold_room', out);
    out.nested.n = 2;
    expect(d.at('hold_room.nested.n')).toBe(1);
  });

  it('find returns the newest top-level value with that name', () => {
    const d = createDataStore();
    d.put('hold_room', { holdId: 'H-1' });
    d.put('extend_hold', { expiresAt: 'x' });
    d.put('hold_room', { holdId: 'H-2' });
    expect(d.find('holdId')).toBe('H-2');
    expect(d.find('expiresAt')).toBe('x');
    expect(d.find('missing')).toBeUndefined();
  });

  it('ignores inherited keys', () => {
    const d = createDataStore();
    d.put('a', { x: 1 });
    expect(d.find('constructor')).toBeUndefined();
    expect(d.at('a.__proto__')).toBeUndefined();
    expect(d.at('a.toString')).toBeUndefined();
  });

  it('notifies subscribers and clears', () => {
    const d = createDataStore();
    const seen: string[] = [];
    const off = d.subscribe((a) => seen.push(a));
    d.put('get_policies', { taxesIncluded: true });
    off();
    d.put('get_policies', { taxesIncluded: false });
    expect(seen).toEqual(['get_policies']);
    d.clear();
    expect(d.get('get_policies')).toBeUndefined();
  });
});

describe('teeActions', () => {
  const make = (): { registered: unknown[]; actions: { register(d: never): unknown; other: number } } => {
    const registered: unknown[] = [];
    return { registered, actions: { register: (d: never) => registered.push(d), other: 7 } };
  };

  it('stores each action result and returns it unchanged', async () => {
    const d = createDataStore();
    const { registered, actions } = make();
    const tee = teeActions(actions, d);
    expect(tee.other).toBe(7);
    tee.register({ name: 'search_rooms', description: 'x', execute: async (a: { n: number }) => ({ count: a.n }) } as never);
    const def = registered[0] as { name: string; description: string; execute: (a: unknown, c: unknown) => Promise<unknown> };
    expect(def.description).toBe('x');
    expect(await def.execute({ n: 3 }, {})).toEqual({ count: 3 });
    expect(d.at('search_rooms.count')).toBe(3);
  });

  it('keeps sly_data out of the store but still returns it to the runtime', async () => {
    const d = createDataStore();
    const { registered, actions } = make();
    teeActions(actions, d).register({ name: 'book_room', execute: () => ({ bookingId: 'SB-4821', sly_data: { guestName: 'Asha' } }) } as never);
    const def = registered[0] as { execute: () => Promise<{ sly_data?: unknown }> };
    expect((await def.execute()).sly_data).toEqual({ guestName: 'Asha' });
    expect(d.get('book_room')).toEqual({ bookingId: 'SB-4821' });
    expect(JSON.stringify(d.get('book_room'))).not.toContain('Asha');
  });

  it('does not store a failed action, and passes the error on', async () => {
    const d = createDataStore();
    const { registered, actions } = make();
    teeActions(actions, d).register({ name: 'book_room', execute: () => Promise.reject(new Error('timeout')) } as never);
    const def = registered[0] as { execute: () => Promise<unknown> };
    await expect(def.execute()).rejects.toThrow('timeout');
    expect(d.get('book_room')).toBeUndefined();
  });

  it('passes args and context through', async () => {
    const d = createDataStore();
    const seen = vi.fn(() => ({ ok: true }) as JsonValue);
    const { registered, actions } = make();
    teeActions(actions, d).register({ name: 'release_hold', execute: seen } as never);
    await (registered[0] as { execute: (a: unknown, c: unknown) => Promise<unknown> }).execute({ holdId: 'H' }, { requestId: 'r' });
    expect(seen).toHaveBeenCalledWith({ holdId: 'H' }, { requestId: 'r' });
  });
});
