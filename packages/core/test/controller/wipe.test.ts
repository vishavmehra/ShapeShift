import { describe, expect, it, vi } from 'vitest';
import { ENGINE_KEY_PREFIXES, createWiper, removeByPrefix, type KeyStore } from '../../src/controller/wipe';

function fakeStorage(initial: Record<string, string>): KeyStore & { keys(): string[] } {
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

describe('removeByPrefix', () => {
  it('removes every matching key (even though removing shifts the indexes) and nothing else', () => {
    const s = fakeStorage({ 'ss.a': '1', 'ss.b': '2', 'ss-c': '3', shapeshift: '4', theme: 'dark', cart: '5', 'seabreeze.x': '6' });
    expect(removeByPrefix(s, ENGINE_KEY_PREFIXES)).toBe(4);
    expect(s.keys()).toEqual(['theme', 'cart', 'seabreeze.x']);
  });

  it('copes with no storage', () => {
    expect(removeByPrefix(null, ['ss.'])).toBe(0);
  });
});

describe('createWiper', () => {
  it('clears the vault, the extra clearers and the prefixed keys in both stores, and keeps unrelated data', () => {
    const vault = { clear: vi.fn() };
    const cache = vi.fn();
    const session = fakeStorage({ 'ss.flow': 'x', 'seabreeze.booking': 'y', theme: 'dark' });
    const local = fakeStorage({ 'shapeshift.anything': 'z', 'seabreeze.last': 'w', consent: 'yes' });
    createWiper({ vault, clear: [cache], session, local, prefixes: ['seabreeze.'] })();
    expect(vault.clear).toHaveBeenCalledOnce();
    expect(cache).toHaveBeenCalledOnce();
    expect(session.keys()).toEqual(['theme']);
    expect(local.keys()).toEqual(['consent']);
  });

  it('is fine with nothing to clear', () => {
    expect(() => createWiper({})()).not.toThrow();
  });
});
