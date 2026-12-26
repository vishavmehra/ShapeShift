// The Forget me proof (S-52, privacy.md §7): after it, no profile, no key, no vault value, no session or
// local key of ours remains. The real-browser twin of this (the actual IndexedDB database gone) lives in
// tests/onboarding/onboarding.pw.ts.
import { describe, expect, it } from 'vitest';
import { createController } from '../../src/controller/controller';
import { createWiper, type KeyStore } from '../../src/controller/wipe';
import type { Backend, StoredProfile } from '../../src/profile/idb';
import { createProfileStore } from '../../src/profile/store';
import { createVault } from '../../src/vault/vault';
import type { WhyReport } from '../../src/types';

const subtle = globalThis.crypto.subtle;

function storage(initial: Record<string, string>): KeyStore & { keys(): string[] } {
  const m = new Map(Object.entries(initial));
  return {
    get length() {
      return m.size;
    },
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    keys: () => [...m.keys()],
  };
}

describe('Forget me leaves nothing', () => {
  it('removes the sealed profile, its key, the vault and our session and local keys', async () => {
    const db = { key: null as StoredProfile | null };
    const backend: Backend = {
      read: async () => db.key,
      write: async (e) => void (db.key = e),
      destroy: async () => void (db.key = null),
    };
    const store = createProfileStore({ backend, subtle });
    const vault = createVault();
    vault.set('guestName', 'Asha Rao');
    const session = storage({ 'ss.flow.state': '{}', 'seabreeze.draft': 'x', 'shapeshift.plan': 'y', unrelated: 'keep' });
    const local = storage({ 'ss-seen-hint': '1', 'seabreeze.last': 'z', theme: 'dark' });
    const controller = createController({
      store,
      site: { show: async () => undefined, hide: () => undefined },
      ui: { onboard: async () => ({ preset: 'large-simple' as const, locale: null, share: true, memory: false, pointer: null }), preferences: async () => undefined, header: () => undefined, say: () => undefined },
      explain: () => ({}) as WhyReport,
      wipe: createWiper({ vault, session, local, prefixes: ['seabreeze.'] }),
    });

    await controller.open();
    expect(db.key).not.toBeNull();
    expect(vault.size).toBe(1);

    await controller.forget();

    expect(db.key).toBeNull(); // the key and the data are one record each in one database, which is destroyed
    expect(store.current()).toBeNull();
    expect((await createProfileStore({ backend, subtle }).load()).kind).toBe('none');
    expect(vault.size).toBe(0);
    expect(vault.forAction(['guestName'])).toEqual({});
    expect(session.keys()).toEqual(['unrelated']);
    expect(local.keys()).toEqual(['theme']);
  });
});
