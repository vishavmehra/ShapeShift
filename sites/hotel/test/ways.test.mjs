// WCAG 2.4.5 Multiple Ways (tracker T-761): a page that is not a step in a process can be reached in at least two ways. A way is the main
// navigation or the header (on every page), the footer (on every page), or a link in the content of another page. Hotel and taxi.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

// Steps in a process (2.4.5 does not ask for two ways to these): each is reached from the step before it.
const PROCESS = { hotel: new Set(["book.html", "review.html", "confirmation.html"]), taxi: new Set(["quote.html"]) };
const part = (html, tag) => (html.match(new RegExp(`<${tag}\\b[\\s\\S]*?</${tag}>`, "g")) ?? []).join("");
const hrefs = (html) => new Set([...html.matchAll(/href="([a-z-]+\.html)/g)].map((m) => m[1]));

for (const site of ["hotel", "taxi"]) {
  test(`${site}: every page outside a process has two or more ways in`, () => {
    const dir = fileURLToPath(new URL(`../../${site}/`, import.meta.url));
    const pages = readdirSync(dir).filter((file) => file.endsWith(".html"));
    const parts = Object.fromEntries(
      pages.map((file) => {
        const html = readFileSync(dir + file, "utf8");
        return [file, { nav: hrefs(part(html, "nav") + part(html, "header")), footer: hrefs(part(html, "footer")), content: hrefs(part(html, "main")) }];
      }),
    );
    const found = [];
    for (const target of pages.filter((file) => !PROCESS[site].has(file))) {
      const others = pages.filter((file) => file !== target);
      const ways = [
        others.every((file) => parts[file].nav.has(target)) ? "navigation" : null,
        others.every((file) => parts[file].footer.has(target)) ? "footer" : null,
        ...others.filter((file) => parts[file].content.has(target)).map((file) => `content of ${file}`),
      ].filter(Boolean);
      if (ways.length < 2) found.push(`${target}: ${ways.join(", ") || "no way"}`);
    }
    assert.deepEqual(found, []);
  });
}
