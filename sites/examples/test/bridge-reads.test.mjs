// U-11 (technical-doc §14, handover §4): do the spec examples expose shared reads through the bridge? Read from the example
// sources at the pinned commit (unmodified.test.mjs keeps them byte for byte), so the answer is a check, not a claim in a doc:
// the guesthouse and the harbor tours each declare reads with `availability: "bridge"`, and nothing that writes is shared.
// Static only: this does not show a bridge call working in a browser (handover still lists that as not seen).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

/** The actions a bridge-actions.js shares: for each `availability: "bridge"` line, the effect just above it and the name above that. */
function sharedActions(site) {
  const lines = readFileSync(join(root, site, "bridge", "bridge-actions.js"), "utf8").split(/\r?\n/u);
  const found = [];
  lines.forEach((line, i) => {
    if (!/^\s*availability:\s*"bridge"/u.test(line)) return;
    const effect = /effect:\s*"(\w+)"/u.exec(lines[i - 1] ?? "")?.[1];
    const name = lines.slice(Math.max(0, i - 4), i).map((l) => /^\s*name:\s*"(\w+)"/u.exec(l)?.[1]).find(Boolean);
    found.push({ name, effect });
  });
  return found;
}

const EXPECTED = {
  guesthouse_agentified: ["get_guesthouse_state", "get_house_policies", "search_rooms", "quote_stay"],
  harbor_tours_agentified: ["get_tours_state", "get_good_to_know", "find_departures"],
};

for (const [site, names] of Object.entries(EXPECTED)) {
  test(`${site} shares its reads through the bridge, and only reads`, () => {
    const shared = sharedActions(site);
    assert.deepEqual(shared.map((a) => a.name), names);
    assert.deepEqual([...new Set(shared.map((a) => a.effect))], ["read"], "a bridge action that writes would let a peer change the site");
  });

  test(`${site} names the bridge module in its bridge manifest`, () => {
    const manifest = JSON.parse(readFileSync(join(root, site, "bridge", "agent-manifest.json"), "utf8"));
    assert.equal(manifest.actions.module, "./bridge-actions.js");
  });
}
