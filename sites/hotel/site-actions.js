// Registers Seabreeze Hotel's actions with the agent runtime.
// agent-manifest.json loads this module through "actions.module". Only the names in
// "actions.agentTools" become model tools, called website_<name>.
// The business rules are in backend/hotel-backend.js, which the pages use too; this file only
// builds the runtime definitions (backend/runtime-actions.js).
// Import the pages' modules by the same URL the pages use (no ?v= query), or the actions would get a
// second copy with its own state.
import { loadSite } from "./js/site.js";
import { buildActions } from "./backend/runtime-actions.js";
import { gate, ledger } from "./js/write-gate.js";

/** The runtime calls this with a registry facade that has register(definition). */
export async function registerActions(actions) {
  const site = await loadSite();
  const origin = globalThis.location?.origin ?? new URL(import.meta.url).origin;
  const askWrite = (item) => gate.askWrite(item);
  for (const definition of buildActions(site, { origin, ledger, askWrite })) actions.register(definition);
}
