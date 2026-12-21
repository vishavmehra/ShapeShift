// Test helper: reads the site's files from disk. Not a test file.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const siteDir = fileURLToPath(new URL("../", import.meta.url));
export const readText = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
export const readJson = (path) => JSON.parse(readText(path));

export function loadSite() {
  return {
    taxi: readJson("data/taxi.json"),
    glossary: readJson("glossary.json"),
    copy: readJson("copy/en.json"),
  };
}
