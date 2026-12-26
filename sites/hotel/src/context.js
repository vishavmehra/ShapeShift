// Loads the site data and builds the copy and format helpers used to generate the pages.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { makeCopy, makeFormat } from "../js/copy.js";

export const siteRoot = fileURLToPath(new URL("../", import.meta.url));
const json = (path) => JSON.parse(readFileSync(`${siteRoot}${path}`, "utf8"));

export function loadContext() {
  const hotel = json("data/hotel.json");
  const rooms = json("data/rooms.json").rooms;
  const glossary = json("glossary.json");
  const copy = json("copy/en.json");
  const { t, tn } = makeCopy(copy);
  return {
    hotel,
    rooms,
    glossary,
    copy,
    t,
    tn,
    fmt: makeFormat(hotel),
    // The production origin (deploy/pages/hotel.toml): a share image needs an absolute address.
    origin: json("data/origin.json").origin,
    name: (id) => glossary.names[id].en,
    term: (id) => glossary.locked[id].en,
    maxCapacity: Math.max(...rooms.map((r) => r.maxGuests)),
  };
}
