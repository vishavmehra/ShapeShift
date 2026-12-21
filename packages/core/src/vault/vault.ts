// The vault: personal values (name, email, arrival time) in memory for the page's life, nothing else.
// It is the only place PII lives (CLAUDE.md §11). Events carry `ref()` pointers; actions get the
// boxed values as sly_data through `forAction()`. It never logs and never persists.
import { VAULT_MAX_FIELDS } from '../config/thresholds';
import type { PiiValue, SlyData, VaultKey, VaultReader, VaultRef } from '../types';
import { box } from './pii';
import { readerOf } from './reader';

/**
 * Keys the pinned runtime forwards to other origins (`http_headers`, `backend_token`; privacy.md PQ-4,
 * seams.txt §3.15) and keys it refuses as unsafe. A personal value must never sit under one of them.
 */
export const RESERVED_VAULT_KEYS: ReadonlySet<string> = new Set([
  'http_headers',
  'backend_token',
  '__proto__',
  'prototype',
  'constructor',
]);

// Same shape the runtime accepts for a sly_data key (actions.js slyKey).
const KEY = /^[A-Za-z_][\w-]{0,63}$/;

export type VaultResult = { readonly ok: true; readonly ref: VaultRef } | { readonly ok: false; readonly reason: 'key' | 'reserved' | 'full' | 'empty' };

export interface Vault {
  /** Store a personal value. Rejects reserved or malformed keys and values that would exceed the field limit. */
  set(key: string, value: string): VaultResult;
  has(key: string): boolean;
  /** The pointer a FlowEvent may carry. */
  ref(key: string): VaultRef;
  /** Boxed values for the keys an action declares in `slyData.reads`. Reserved keys never pass. */
  forAction(reads: readonly string[]): SlyData;
  /**
   * The one read-only view of the values, as text, for drawing them: a `$vault.<field>` review line (D-111, SC 3.3.4).
   * The vault never opens a box itself: `open` is the port's (ports/direct-action-port.ts), the one place that may (R6).
   * Hand the view to the shell and nowhere else. It reads live, so a cleared vault shows nothing, and it can neither
   * store nor delete.
   */
  reader(open: (value: PiiValue) => string): VaultReader;
  readonly size: number;
  /** "Forget me" (flow.md S-52) and tab restore: the vault starts empty. */
  clear(): void;
}

export function createVault(): Vault {
  const store = new Map<string, PiiValue>();
  return {
    set(key, value) {
      if (RESERVED_VAULT_KEYS.has(key)) return { ok: false, reason: 'reserved' };
      if (!KEY.test(key)) return { ok: false, reason: 'key' };
      if (value.length === 0) return { ok: false, reason: 'empty' };
      if (!store.has(key) && store.size >= VAULT_MAX_FIELDS) return { ok: false, reason: 'full' };
      store.set(key, box(value));
      return { ok: true, ref: { $vault: key as VaultKey } };
    },
    has: (key) => store.has(key),
    ref: (key) => ({ $vault: key as VaultKey }),
    forAction(reads) {
      const out: Record<string, PiiValue> = {};
      for (const key of reads) {
        const v = RESERVED_VAULT_KEYS.has(key) ? undefined : store.get(key);
        if (v !== undefined) out[key] = v;
      }
      return out;
    },
    reader: (open) => readerOf((key) => (RESERVED_VAULT_KEYS.has(key) ? undefined : store.get(key)), open),
    get size() {
      return store.size;
    },
    clear: () => store.clear(),
  };
}
