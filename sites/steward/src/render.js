// Generates the site's HTML pages and its _headers file from the data, copy and glossary.
//   node sites/steward/src/render.js          writes the pages and _headers next to index.html
// The generated files are committed; test/pages.test.mjs and test/headers.test.mjs fail if they are stale.
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { loadContext, siteRoot } from "./context.js";
import { home, privacy } from "./pages.js";
import { renderHeaders } from "./headers.js";

/** { "index.html": "<!doctype html>...", "privacy.html": ..., "_headers": ... } */
export function renderAll(ctx = loadContext()) {
  return { "index.html": home(ctx), "privacy.html": privacy(ctx), _headers: renderHeaders(ctx) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const [file, text] of Object.entries(renderAll())) {
    writeFileSync(`${siteRoot}${file}`, text);
    console.log(`wrote ${file}`);
  }
}
