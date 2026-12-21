// Test helper: reads the site's JSON from disk. Not a test file.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const siteDir = fileURLToPath(new URL("../", import.meta.url));
const readJson = (path) => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), "utf8"));

export function loadSite() {
  return {
    hotel: readJson("data/hotel.json"),
    rooms: readJson("data/rooms.json"),
    glossary: readJson("glossary.json"),
    copy: readJson("copy/en.json"),
  };
}
