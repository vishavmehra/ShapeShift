// State stores for the demo backend: { load(): state | null, save(state): void }.
// The state holds bookings only. It never holds names or phone numbers.
export function memoryStore() {
  let state = null;
  return {
    load: () => (state === null ? null : structuredClone(state)),
    save: (next) => {
      state = structuredClone(next);
    },
  };
}

export function webStore(storage, key = "harbourtaxis.demo.v1") {
  return {
    load: () => {
      const raw = storage.getItem(key);
      return raw === null ? null : JSON.parse(raw);
    },
    save: (next) => storage.setItem(key, JSON.stringify(next)),
  };
}
