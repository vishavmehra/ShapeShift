// The profile store (technical-doc §3.1, privacy.md §7, flow.md S-01 and S-52).
// On device: AES-GCM sealed in IndexedDB under a non-extractable key (profile/crypto.ts, idb.ts).
// Memory-only: a visitor on a shared computer chooses it; it is also the fallback when IndexedDB or
// WebCrypto is missing. In both cases the profile is held in memory for the page's life and nothing
// is written. The store never touches web storage and never sends anything anywhere (R6, P-03).
import { open, seal, generateKey } from './crypto';
import { decodeProfile, encodeProfile, parseProfile } from './codec';
import { faultBackend } from '../debug/shell-faults';
import { createIdbBackend, type Backend } from './idb';
import type { NeedsProfile } from '../types';

export type MemoryReason = 'chosen' | 'unavailable';
export interface StoreState {
  readonly mode: 'device' | 'memory';
  /** Why nothing is written; `null` on device. */
  readonly reason: MemoryReason | null;
}

export type LoadResult =
  | { readonly kind: 'none' }
  | { readonly kind: 'profile'; readonly profile: NeedsProfile }
  /** A stored profile that cannot be used (a newer version, or it does not authenticate): onboarding is offered. */
  | { readonly kind: 'ignored'; readonly reason: 'future' | 'invalid' };

export type SaveResult =
  | { readonly ok: true; readonly persisted: boolean }
  | { readonly ok: false; readonly reason: 'too_big' | 'invalid' };

export interface StoreDeps {
  /** Where the sealed profile lives; `null` or absent means memory only. */
  readonly backend?: Backend | null;
  readonly subtle?: SubtleCrypto | null;
  /** Start in memory-only mode (a kiosk page can pass `true`). */
  readonly memoryOnly?: boolean;
}

export interface ProfileStore {
  state(): StoreState;
  /** The profile in memory, after `load` or `save`. */
  current(): NeedsProfile | null;
  load(): Promise<LoadResult>;
  save(profile: NeedsProfile): Promise<SaveResult>;
  /**
   * Turning it on deletes any copy already on this device (the shared-computer promise) and writes nothing
   * more; turning it off writes the profile in memory, if there is one. Resolves true when it did what was asked.
   */
  setMemoryOnly(on: boolean): Promise<boolean>;
  /** Wipes memory and deletes the database (key and data). Resolves true when the browser confirmed the delete. */
  forget(): Promise<boolean>;
}

/** The real browser's parts, `null` where one is missing (an old browser, a private mode that blocks IndexedDB). */
export function browserStoreDeps(): Pick<StoreDeps, 'backend' | 'subtle'> {
  let idb: IDBFactory | undefined;
  try {
    idb = (globalThis as { indexedDB?: IDBFactory }).indexedDB; // some sandboxed frames throw on access
  } catch {
    idb = undefined;
  }
  return { backend: faultBackend(idb === undefined ? null : createIdbBackend(idb)), subtle: globalThis.crypto?.subtle ?? null };
}

export function createProfileStore(deps: StoreDeps): ProfileStore {
  const backend = deps.backend ?? null;
  const subtle = deps.subtle ?? null;
  let memory: NeedsProfile | null = null;
  let chosen = deps.memoryOnly === true;
  let broken = backend === null || subtle === null;

  const reason = (): MemoryReason | null => (chosen ? 'chosen' : broken ? 'unavailable' : null);
  const writable = (): boolean => !chosen && !broken && backend !== null && subtle !== null;

  async function persist(profile: NeedsProfile): Promise<boolean> {
    const bytes = encodeProfile(profile);
    if (!writable() || backend === null || subtle === null || bytes === null) return false;
    try {
      // A fresh key for every write: no key is ever used twice, and the old one is replaced with the old data.
      const key = await generateKey(subtle);
      await backend.write({ key, sealed: await seal(subtle, key, bytes) });
      return true;
    } catch {
      broken = true;
      return false;
    }
  }

  return {
    state: () => ({ mode: reason() === null ? 'device' : 'memory', reason: reason() }),
    current: () => memory,
    async load() {
      if (memory !== null) return { kind: 'profile', profile: memory };
      if (!writable() || backend === null || subtle === null) return { kind: 'none' };
      try {
        const stored = await backend.read();
        if (stored === null) return { kind: 'none' };
        const bytes = await open(subtle, stored.key, stored.sealed);
        const parsed = bytes === null ? null : decodeProfile(bytes);
        if (parsed === null || !parsed.ok) return { kind: 'ignored', reason: parsed === null ? 'invalid' : parsed.reason };
        memory = parsed.profile;
        return { kind: 'profile', profile: parsed.profile };
      } catch {
        broken = true;
        return { kind: 'none' };
      }
    },
    async save(profile) {
      const checked = parseProfile(profile);
      if (!checked.ok) return { ok: false, reason: 'invalid' };
      if (encodeProfile(checked.profile) === null) return { ok: false, reason: 'too_big' };
      memory = checked.profile;
      return { ok: true, persisted: await persist(checked.profile) };
    },
    async setMemoryOnly(on) {
      chosen = on;
      if (on) return backend === null ? true : backend.destroy().then(() => true, () => false);
      return memory === null ? true : persist(memory);
    },
    async forget() {
      memory = null;
      chosen = deps.memoryOnly === true;
      broken = backend === null || subtle === null;
      if (backend === null) return true;
      return backend.destroy().then(() => true, () => false);
    },
  };
}
