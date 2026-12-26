// Loads the site data and builds the copy and format helpers used to generate the pages.
// The fares on the pages come from the same backend the actions use, so they cannot drift.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { makeCopy, makeFormat } from "../js/copy.js";
import { createTaxiBackend } from "../backend/taxi-backend.js";
import { memoryStore } from "../backend/stores.js";

export const siteRoot = fileURLToPath(new URL("../", import.meta.url));
const json = (path) => JSON.parse(readFileSync(`${siteRoot}${path}`, "utf8"));

export function loadContext() {
  const taxi = json("data/taxi.json");
  const glossary = json("glossary.json");
  const copy = json("copy/en.json");
  const { t, tn } = makeCopy(copy);
  const backend = createTaxiBackend({ taxi, glossary, copy, store: memoryStore() });
  return {
    taxi,
    glossary,
    copy,
    t,
    tn,
    fmt: makeFormat(taxi),
    backend,
    // The production origin (deploy/pages/taxi.toml): a share image needs an absolute address.
    origin: json("data/origin.json").origin,
    name: (id) => glossary.names[id].en,
    term: (id) => glossary.locked[id].en,
  };
}
