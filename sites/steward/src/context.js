// Loads the site data and builds the copy helper used to generate the pages.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { makeCopy } from "../js/copy.js";
import { createPrefs } from "../js/prefs.js";

export const siteRoot = fileURLToPath(new URL("../", import.meta.url));
const json = (path) => JSON.parse(readFileSync(`${siteRoot}${path}`, "utf8"));

export function loadContext() {
  const settings = json("data/steward.json");
  const peers = json("data/peers.json");
  const glossary = json("glossary.json");
  const copy = json("copy/en.json");
  const memory = { getItem: () => null, setItem: () => {} };
  return {
    settings,
    peers,
    glossary,
    copy,
    prefs: createPrefs(memory, settings),
    ...makeCopy(copy),
    name: (id) => glossary.names[id].en,
    /** [{ id, network, nameId, origin }]: production origins (D-134). */
    sites: peers.peers,
  };
}
