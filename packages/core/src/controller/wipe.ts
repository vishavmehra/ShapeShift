// "Forget me" beyond the profile store (flow.md S-52, privacy.md §7): the vault, the plan cache and any
// session state the engine or the site kept. The engine never names browser storage itself (S1, D-104a);
// the page's glue hands in the two storage objects it already owns, and this file only removes keys.
// Only keys that begin with a prefix are removed, so a site's unrelated data (a cart, a theme) stays.

/** The part of `Storage` this needs. */
export interface KeyStore {
  readonly length: number;
  key(index: number): string | null;
  removeItem(key: string): void;
}

/** What the engine's own keys start with. A site adds its own (the hotel's `seabreeze.`). */
export const ENGINE_KEY_PREFIXES: readonly string[] = ['shapeshift', 'ss.', 'ss-', 'ss_'];

/** Removes every key that starts with one of `prefixes`. Returns how many it removed. */
export function removeByPrefix(store: KeyStore | null, prefixes: readonly string[]): number {
  if (store === null) return 0;
  const doomed: string[] = [];
  for (let i = 0; i < store.length; i += 1) {
    const key = store.key(i);
    if (key !== null && prefixes.some((p) => key.startsWith(p))) doomed.push(key);
  }
  for (const key of doomed) store.removeItem(key);
  return doomed.length;
}

export interface WipeParts {
  /** `vault.clear()`: names, emails and the like. */
  readonly vault?: { clear(): void };
  /** Anything else held in memory that came from the profile: the plan cache, a last-solved report. */
  readonly clear?: readonly (() => void)[];
  /** The tab's session storage and the origin's local storage, if the page has them (`window.sessionStorage`). */
  readonly session?: KeyStore | null;
  readonly local?: KeyStore | null;
  /** The site's own key prefixes, added to the engine's. */
  readonly prefixes?: readonly string[];
}

export function createWiper(parts: WipeParts): () => void {
  const prefixes = [...ENGINE_KEY_PREFIXES, ...(parts.prefixes ?? [])];
  return () => {
    parts.vault?.clear();
    for (const clear of parts.clear ?? []) clear();
    removeByPrefix(parts.session ?? null, prefixes);
    removeByPrefix(parts.local ?? null, prefixes);
  };
}
