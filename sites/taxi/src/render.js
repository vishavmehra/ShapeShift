// Generates the site's HTML pages from the data, copy and glossary.
//   node sites/taxi/src/render.js          writes the pages next to index.html
// The generated .html files are committed; test/pages.test.js fails if they are stale.
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { loadContext, siteRoot } from "./context.js";
import { booking, home, quote } from "./pages.js";
import { help } from "./pages-help.js";

/** { "index.html": "<!doctype html>...", ... } */
export function renderAll(ctx = loadContext()) {
  return { "index.html": home(ctx), "quote.html": quote(ctx), "booking.html": booking(ctx), "help.html": help(ctx) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const [file, html] of Object.entries(renderAll())) {
    writeFileSync(`${siteRoot}${file}`, html);
    console.log(`wrote ${file}`);
  }
}
