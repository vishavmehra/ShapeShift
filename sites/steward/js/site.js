// Loads the site's data and copy. Page scripts and the actions module call loadSite() and use the result;
// they never format strings themselves.
import { makeCopy } from "./copy.js";
import { createPrefs } from "./prefs.js";

const getJson = async (path) => {
  const response = await fetch(new URL(path, import.meta.url));
  if (!response.ok) throw new Error(`Could not load ${path}`);
  return response.json();
};

export async function loadSite() {
  const [settings, peers, glossary, copy] = await Promise.all([
    getJson("../data/steward.json"),
    getJson("../data/peers.json"),
    getJson("../glossary.json"),
    getJson("../copy/en.json"),
  ]);
  return {
    settings,
    peers,
    glossary,
    ...makeCopy(copy),
    name: (id) => glossary.names[id].en,
    prefs: createPrefs(sessionStorage, settings),
  };
}
