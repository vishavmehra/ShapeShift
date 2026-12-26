// Shared setup for the Steward tests. Not a test file: the runner glob "sites/steward/test/*.test.*" does not
// match this name. Each .test.mjs file runs in its own process, so each gets its own page.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ActionRegistry } from "../runtime/actions.js";

export const BASE = "http://localhost:8883";
export const NETWORK = "steward";
export const siteDir = fileURLToPath(new URL("../", import.meta.url));
export const readText = (relative) => readFileSync(`${siteDir}${relative}`, "utf8");
export const readJson = (relative) => JSON.parse(readText(relative));

const memory = () => {
  const values = new Map();
  return {
    getItem: (key) => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
    clear: () => values.clear(),
  };
};
for (const name of ["localStorage", "sessionStorage"]) {
  Object.defineProperty(globalThis, name, { value: memory(), writable: true, configurable: true });
}
globalThis.location = new URL(`${BASE}/`);
globalThis.fetch = async (url) => ({ ok: true, json: async () => JSON.parse(readFileSync(fileURLToPath(url), "utf8")) });

const { registerActions } = await import("../site-actions.js");
const { loadSite } = await import("../js/site.js");
export { loadSite };

/** Choose a presentation as the home page does, for the next call. */
export async function choose(preset) {
  (await loadSite()).prefs.set(preset);
}

const scope = { base: BASE, network: NETWORK };
export async function registry() {
  const actions = new ActionRegistry();
  await registerActions({ register: actions.register.bind(actions, scope) });
  return actions;
}

/** Run one action straight through the registry, as the runtime does: arguments and result are validated. */
export async function call(actions, name, args = {}) {
  const entry = actions.catalog(scope).find((candidate) => candidate.name === name);
  if (!entry) throw new Error(`Action ${name} is not registered.`);
  const plan = actions.prepare({ kind: "action", action: entry.ref, arguments: args });
  const receipts = await actions.execute(plan, async () => true, `test-${name}`);
  return receipts?.[0];
}
