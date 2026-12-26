// Generates the site's HTML pages from the data, copy and glossary.
//   node sites/hotel/src/render.js          writes the pages next to index.html
// The generated .html files are committed; test/pages.test.js fails if they are stale.
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { loadContext, siteRoot } from "./context.js";
import { home, rooms, roomPage } from "./pages-browse.js";
import { book, review, confirmation, findBooking } from "./pages-book.js";
import { help } from "./pages-help.js";

/** { "index.html": "<!doctype html>...", ... } */
export function renderAll(ctx = loadContext()) {
  return {
    "index.html": home(ctx),
    "rooms.html": rooms(ctx),
    ...Object.fromEntries(ctx.rooms.map((room) => [`room-${room.id}.html`, roomPage(ctx, room)])),
    "book.html": book(ctx),
    "review.html": review(ctx),
    "confirmation.html": confirmation(ctx),
    "find-booking.html": findBooking(ctx),
    "help.html": help(ctx),
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const [file, html] of Object.entries(renderAll())) {
    writeFileSync(`${siteRoot}${file}`, html);
    console.log(`wrote ${file}`);
  }
}
