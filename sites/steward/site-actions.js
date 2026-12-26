// Registers Steward's actions with the agent runtime.
// agent-manifest.json loads this module through "actions.module". Only the names in "actions.agentTools"
// become model tools, called website_<name>. The rules are in backend/steward-actions.js; this file only
// loads the site and registers what that file builds.
import { loadSite } from "./js/site.js";
import { buildActions } from "./backend/steward-actions.js";

/** The runtime calls this with a registry facade that has register(definition). */
export async function registerActions(actions) {
  const site = await loadSite();
  for (const definition of buildActions(site)) actions.register(definition);
}
