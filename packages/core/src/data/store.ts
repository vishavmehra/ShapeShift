// DataStore: the latest output of every action, in memory, for the page's life (architecture.md §5.1).
// Fed by the `registerActions` tee, read by flow guards and the compiler (option lists, bound text).
// Outputs may hold names, so this store is never persisted, never logged, never put in a FlowEvent.
import type { ActionName, JsonValue } from '../types';

export interface DataStore {
  put(action: ActionName, output: JsonValue): void;
  /** Latest output of an action. */
  get(action: ActionName): JsonValue | undefined;
  /** Value at `action.path`, for example `search_rooms.rooms` or `get_room_details.cleaningFee`. */
  at(path: string): JsonValue | undefined;
  /** Newest top-level property called `name` across all outputs, for example `holdId`. */
  find(name: string): JsonValue | undefined;
  clear(): void;
  subscribe(listener: (action: ActionName) => void): () => void;
}

const isRecord = (v: unknown): v is Readonly<Record<string, JsonValue>> => typeof v === 'object' && v !== null && !Array.isArray(v);
const own = (o: Readonly<Record<string, JsonValue>>, k: string): JsonValue | undefined => (Object.hasOwn(o, k) ? o[k] : undefined);

export function createDataStore(): DataStore {
  // A Map keeps insertion order; re-inserting on put makes the last key the newest.
  const outputs = new Map<ActionName, JsonValue>();
  const listeners = new Set<(action: ActionName) => void>();
  const get = (action: ActionName): JsonValue | undefined => outputs.get(action);
  return {
    put(action, output) {
      outputs.delete(action);
      outputs.set(action, structuredClone(output));
      for (const l of [...listeners]) l(action);
    },
    get,
    at(path) {
      const [action, ...rest] = path.split('.');
      let cur = get(action ?? '');
      for (const key of rest) {
        if (Array.isArray(cur)) cur = /^\d+$/.test(key) ? cur[Number(key)] : undefined;
        else cur = isRecord(cur) ? own(cur, key) : undefined;
      }
      return cur;
    },
    find(name) {
      for (const out of [...outputs.values()].reverse()) if (isRecord(out) && Object.hasOwn(out, name)) return own(out, name);
      return undefined;
    },
    clear: () => outputs.clear(),
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}
