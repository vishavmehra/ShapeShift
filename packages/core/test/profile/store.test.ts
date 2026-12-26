import { describe, expect, it } from 'vitest';
import type { Backend, StoredProfile } from '../../src/profile/idb';
import { createProfileStore } from '../../src/profile/store';
import { generateKey, seal } from '../../src/profile/crypto';
import type { IsoDate, NeedsProfile } from '../../src/types';

const subtle = globalThis.crypto.subtle;
const profile = (preset: NeedsProfile['preset'] = 'large-simple'): NeedsProfile => ({
  v: 1,
  needs: {},
  preset: preset as NonNullable<NeedsProfile['preset']>,
  share: true,
  updated: '2026-12-22' as IsoDate,
});

/** A backend that remembers its calls, so a test can see what was written and what was destroyed. */
function fakeBackend(opts: { failWrite?: boolean; failRead?: boolean } = {}): Backend & { held: StoredProfile | null; writes: number; destroys: number } {
  const b = {
    held: null as StoredProfile | null,
    writes: 0,
    destroys: 0,
    async read() {
      if (opts.failRead === true) throw new Error('blocked');
      return b.held;
    },
    async write(entry: StoredProfile) {
      if (opts.failWrite === true) throw new Error('quota');
      b.writes += 1;
      b.held = entry;
    },
    async destroy() {
      b.destroys += 1;
      b.held = null;
    },
  };
  return b;
}

describe('profile store', () => {
  it('saves sealed, and a new store reads it back', async () => {
    const backend = fakeBackend();
    const a = createProfileStore({ backend, subtle });
    expect(await a.save(profile())).toEqual({ ok: true, persisted: true });
    expect(a.state()).toEqual({ mode: 'device', reason: null });
    expect(backend.held?.key.extractable).toBe(false);
    expect(new TextDecoder().decode(backend.held?.sealed.ct)).not.toContain('large-simple');

    const b = createProfileStore({ backend, subtle });
    const loaded = await b.load();
    expect(loaded).toEqual({ kind: 'profile', profile: profile() });
  });

  it('starts empty', async () => {
    expect(await createProfileStore({ backend: fakeBackend(), subtle }).load()).toEqual({ kind: 'none' });
  });

  it('ignores a stored profile it cannot trust (wrong key for the data, or a newer version)', async () => {
    const backend = fakeBackend();
    const keyA = await generateKey(subtle);
    const keyB = await generateKey(subtle);
    backend.held = { key: keyB, sealed: await seal(subtle, keyA, new TextEncoder().encode('{}')) };
    expect(await createProfileStore({ backend, subtle }).load()).toEqual({ kind: 'ignored', reason: 'invalid' });

    const future = new TextEncoder().encode(JSON.stringify({ v: 9, needs: {}, updated: '2026-12-22' }));
    backend.held = { key: keyA, sealed: await seal(subtle, keyA, future) };
    expect(await createProfileStore({ backend, subtle }).load()).toEqual({ kind: 'ignored', reason: 'future' });
  });

  it('refuses a profile that does not validate', async () => {
    const s = createProfileStore({ backend: fakeBackend(), subtle });
    expect(await s.save({ ...profile(), updated: 'soon' as IsoDate })).toEqual({ ok: false, reason: 'invalid' });
    expect(s.current()).toBeNull();
  });

  it('memory-only: writes nothing, keeps the profile for the page, and says why', async () => {
    const backend = fakeBackend();
    const s = createProfileStore({ backend, subtle, memoryOnly: true });
    expect(await s.save(profile())).toEqual({ ok: true, persisted: false });
    expect(backend.writes).toBe(0);
    expect(s.current()).toEqual(profile());
    expect(s.state()).toEqual({ mode: 'memory', reason: 'chosen' });
  });

  it('turning memory-only on deletes the copy already on the device; turning it off writes again', async () => {
    const backend = fakeBackend();
    const s = createProfileStore({ backend, subtle });
    await s.save(profile());
    expect(backend.held).not.toBeNull();
    expect(await s.setMemoryOnly(true)).toBe(true);
    expect(backend.held).toBeNull();
    await s.save(profile('one-step'));
    expect(backend.held).toBeNull();
    expect(await s.setMemoryOnly(false)).toBe(true);
    expect(backend.held).not.toBeNull();
    expect(s.state().mode).toBe('device');
  });

  it('falls back to memory when storage or WebCrypto is missing', async () => {
    for (const deps of [{ backend: null, subtle }, { backend: fakeBackend(), subtle: null }, {}]) {
      const s = createProfileStore(deps);
      expect(s.state()).toEqual({ mode: 'memory', reason: 'unavailable' });
      expect(await s.save(profile())).toEqual({ ok: true, persisted: false });
      expect(s.current()).toEqual(profile());
    }
  });

  it('falls back to memory when a write or read fails, and never throws', async () => {
    const w = createProfileStore({ backend: fakeBackend({ failWrite: true }), subtle });
    expect(await w.save(profile())).toEqual({ ok: true, persisted: false });
    expect(w.state()).toEqual({ mode: 'memory', reason: 'unavailable' });
    const r = createProfileStore({ backend: fakeBackend({ failRead: true }), subtle });
    expect(await r.load()).toEqual({ kind: 'none' });
    expect(r.state().reason).toBe('unavailable');
  });

  it('forget wipes memory and the database, and the next load finds nothing', async () => {
    const backend = fakeBackend();
    const s = createProfileStore({ backend, subtle });
    await s.save(profile());
    expect(await s.forget()).toBe(true);
    expect(backend.held).toBeNull();
    expect(backend.destroys).toBe(1);
    expect(s.current()).toBeNull();
    expect(await s.load()).toEqual({ kind: 'none' });
  });

  it('forget reports false when the browser could not delete', async () => {
    const backend = fakeBackend();
    backend.destroy = () => Promise.reject(new Error('blocked'));
    const s = createProfileStore({ backend, subtle });
    await s.save(profile());
    expect(await s.forget()).toBe(false);
    expect(s.current()).toBeNull();
  });
});
