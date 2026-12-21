// Loads the site's data and copy, and wires the demo backend to browser storage.
// Page scripts call loadSite() and use the result; they never format strings themselves.
import { makeCopy, makeFormat } from "./copy.js";
import { createTaxiBackend } from "../backend/taxi-backend.js";
import { webStore } from "../backend/stores.js";

const getJson = async (path) => {
  const response = await fetch(new URL(path, import.meta.url));
  if (!response.ok) throw new Error(`Could not load ${path}`);
  return response.json();
};

/** The site's data and copy tables, for the pages and for the action bridge (bridge/bridge-actions.js). */
export async function loadData() {
  const [taxi, glossary, copy] = await Promise.all([getJson("../data/taxi.json"), getJson("../glossary.json"), getJson("../copy/en.json")]);
  return { taxi, glossary, copy };
}

export async function loadSite() {
  const { taxi, glossary, copy } = await loadData();
  const backend = createTaxiBackend({ taxi, glossary, copy, store: webStore(localStorage) });
  return {
    taxi,
    // The copy table and glossary as files, for SHAPESHIFT, which merges the table with its own.
    copyFile: copy,
    glossary,
    ...makeCopy(copy),
    fmt: makeFormat(taxi),
    backend,
    actions: backend.actions,
    helpers: backend.helpers,
    params: new URLSearchParams(location.search),
  };
}
