// The header of every page (design-doc 19, wireframe 4A.1): the skip link first, the site name, one empty slot where
// SHAPESHIFT mounts "Personalise this site" (scratchpad/integration/b15/header-slot.txt), then Help, in the same
// place on every page. The Help link leads to a page that exists and is the page marked current there.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

const dir = fileURLToPath(new URL("../", import.meta.url));
const pages = readdirSync(dir).filter((file) => file.endsWith(".html"));
const html = (file) => readFileSync(dir + file, "utf8");
const header = (file) => html(file).match(/<header[\s\S]*?<\/header>/)[0];

test("every page has the same Help link and one empty personalise slot after the navigation", () => {
  assert.ok(pages.includes("help.html"), "help.html exists");
  for (const file of pages) {
    const head = header(file);
    const tools = head.match(/<div class="header-tools">[\s\S]*?<\/div>/)?.[0];
    assert.ok(tools, `${file}: header tools`);
    assert.match(tools, /^<div class="header-tools"><span class="header-slot" id="ss-header-slot" data-ss-slot="personalise"[^>]*><\/span><a class="help-link" href="help\.html"[^>]*>Help<\/a><\/div>$/, file);
    assert.ok(head.indexOf("</nav>") < head.indexOf("header-tools"), `${file}: tools come after the navigation, so Tab reaches the pages first`);
    assert.equal(html(file).split('id="ss-header-slot"').length - 1, 1, `${file}: one slot`);
    assert.equal(tools.includes('aria-current="page"'), file === "help.html", `${file}: Help is current only on the Help page`);
  }
});

test("the Help page is a page of its own: one h1, headed sections, links that exist", () => {
  const page = html("help.html");
  assert.equal(page.match(/<h1[\s>]/g).length, 1);
  assert.ok(page.match(/<h2 /g).length >= 3, "sections have headings");
  for (const [, href] of page.matchAll(/<a [^>]*href="([^"#]+)/g)) assert.ok(pages.includes(href) || href.startsWith("css/"), `help.html links to ${href}`);
});
