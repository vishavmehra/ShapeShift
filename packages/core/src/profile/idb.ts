// The profile's on-device home: one IndexedDB database, two stores, one record each (technical-doc §3.1).
// Opened per operation and closed at once, so a "Forget me" that deletes the whole database is never
// blocked by a connection this file left open. Any failure throws; profile/store.ts turns that into the
// memory-only fallback (flow.md S-01 "IndexedDB unavailable", constraints B-07).
import type { Sealed } from './crypto';

export const DB_NAME = 'shapeshift-profile';
const DB_VERSION = 1;
const KEY_STORE = 'key';
const DATA_STORE = 'profile';
/** The one record in each store. The number is the layout version of the record, not the profile's `v`. */
const SLOT = 'v1';

export interface StoredProfile {
  readonly key: CryptoKey;
  readonly sealed: Sealed;
}

export interface Backend {
  /** `null` when nothing is stored (or what is there is not a key and a sealed blob). */
  read(): Promise<StoredProfile | null>;
  write(entry: StoredProfile): Promise<void>;
  /** Deletes the database: key, data and all. Resolves when the browser has done it. */
  destroy(): Promise<void>;
}

const wait = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });

/**
 * `create` false is for reading: when the database is not there, the upgrade is aborted (so no empty database is
 * left behind by a visitor who never saved anything) and the answer is `null`.
 */
function open(factory: IDBFactory, create: boolean): Promise<IDBDatabase | null> {
  return new Promise((resolve, reject) => {
    const request = factory.open(DB_NAME, DB_VERSION);
    let absent = false;
    request.onupgradeneeded = () => {
      if (!create) {
        absent = true;
        request.transaction?.abort();
        return;
      }
      request.result.createObjectStore(KEY_STORE);
      request.result.createObjectStore(DATA_STORE);
    };
    request.onsuccess = () => {
      const db = request.result;
      // Another tab asking to delete the database must not wait on this connection.
      db.onversionchange = () => db.close();
      resolve(db);
    };
    request.onerror = () => (absent ? resolve(null) : reject(request.error ?? new Error('IndexedDB is not available')));
    request.onblocked = () => reject(new Error('IndexedDB is blocked'));
  });
}

async function withDb<T>(factory: IDBFactory, create: boolean, run: (db: IDBDatabase) => Promise<T>): Promise<T | null> {
  const db = await open(factory, create);
  if (db === null) return null;
  try {
    return await run(db);
  } finally {
    db.close();
  }
}

const isSealed = (x: unknown): x is Sealed =>
  typeof x === 'object' && x !== null && 'iv' in x && x.iv instanceof Uint8Array && 'ct' in x && x.ct instanceof ArrayBuffer;

export function createIdbBackend(factory: IDBFactory): Backend {
  return {
    read: () =>
      withDb(factory, false, async (db) => {
        const tx = db.transaction([KEY_STORE, DATA_STORE], 'readonly');
        const [key, sealed] = await Promise.all([wait(tx.objectStore(KEY_STORE).get(SLOT)), wait(tx.objectStore(DATA_STORE).get(SLOT))]);
        return key instanceof CryptoKey && isSealed(sealed) ? { key, sealed } : null;
      }),
    write: (entry) =>
      withDb(
        factory,
        true,
        (db) =>
          new Promise<void>((resolve, reject) => {
            const tx = db.transaction([KEY_STORE, DATA_STORE], 'readwrite');
            tx.objectStore(KEY_STORE).put(entry.key, SLOT);
            tx.objectStore(DATA_STORE).put(entry.sealed, SLOT);
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error ?? new Error('IndexedDB write failed'));
            tx.onabort = () => reject(tx.error ?? new Error('IndexedDB write aborted'));
          }),
      ).then(() => undefined),
    destroy: () =>
      new Promise<void>((resolve, reject) => {
        const request = factory.deleteDatabase(DB_NAME);
        request.onsuccess = () => resolve();
        request.onerror = () => reject(request.error ?? new Error('IndexedDB delete failed'));
        // `blocked` only says another connection is still open; the delete runs as soon as it closes
        // (every connection here closes on `versionchange`), so it is not an error.
      }),
  };
}
