// WCAG 3.2.4 Consistent Identification (tracker T-810, docs/accessibility.md section 2): things that do the same job are named the
// same way on every page. Static text checks over the committed pages of the hotel, the taxi and the Steward; no browser. They cannot
// judge a name, they stop two names for one thing:
//   a link in a navigation has the same words on every page that has it, the skip link, the site name and the Help link are the same
//   everywhere, a field with the same name has the same label on every page, a button with the same id has the same words everywhere.
// The shaped screens use the same copy keys as the pages (js/copy.js), so a key rename shows up in pages.test.js, not here.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

const dir = (site) => fileURLToPath(new URL(`../../${site}/`, import.meta.url));
const pagesOf = (site) => readdirSync(dir(site)).filter((f) => f.endsWith(".html")).map((file) => [file, readFileSync(dir(site) + file, "utf8")]);
const words = (html) => html.replace(/<[^>]*>/g, "").replaceAll("&#39;", "'").replaceAll("&amp;", "&").replace(/\s+/g, " ").trim();

/** key -> Map(text -> [pages]) : every way one thing is named, with where. */
function collect(pages, find) {
  const names = new Map();
  for (const [file, html] of pages) {
    for (const [key, text] of find(html)) {
      const seen = names.get(key) ?? new Map();
      seen.set(text, [...(seen.get(text) ?? []), file]);
      names.set(key, seen);
    }
  }
  return names;
}
const disagreements = (names) => [...names].filter(([, seen]) => seen.size > 1).map(([key, seen]) => `${key}: ${[...seen].map(([text, where]) => `"${text}" on ${where.join(", ")}`).join(" | ")}`);

const navLinks = (html) =>
  [...html.matchAll(/<nav aria-label="([^"]+)">([\s\S]*?)<\/nav>/g)].flatMap(([, label, inner]) =>
    [...inner.matchAll(/<a href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)].map(([, href, text]) => [`nav "${label}" -> ${href}`, words(text)]));
const fields = (html) => {
  const labels = new Map([...html.matchAll(/<label for="([^"]+)">([\s\S]*?)<\/label>/g)].map(([, id, text]) => [id, words(text)]));
  return [...html.matchAll(/<(?:input|select|textarea)\b[^>]*>/g)].flatMap(([tag]) => {
    const id = tag.match(/\sid="([^"]*)"/)?.[1];
    const name = tag.match(/\sname="([^"]*)"/)?.[1];
    const option = /\stype="(?:radio|checkbox)"/.test(tag) ? ` = ${tag.match(/\svalue="([^"]*)"/)?.[1] ?? ""}` : ""; // one name, one label per choice
    return id && name && labels.has(id) ? [[`field ${name}${option}`, labels.get(id)]] : [];
  });
};
const buttons = (html) => [...html.matchAll(/<button\b[^>]*\sid="([^"]+)"[^>]*>([\s\S]*?)<\/button>/g)].map(([, id, text]) => [`button #${id}`, words(text)]);
const once = (pattern) => (html) => [...html.matchAll(pattern)].map(([, text]) => [String(pattern), words(text)]);

for (const site of ["hotel", "taxi", "steward"]) {
  test(`${site}: the same navigation link, field and button has the same words on every page (3.2.4)`, () => {
    const pages = pagesOf(site);
    assert.ok(pages.length >= 2, `${site}: pages were found`);
    for (const [label, find] of [["navigation links", navLinks], ["fields", fields], ["buttons", buttons]]) {
      assert.deepEqual(disagreements(collect(pages, find)), [], `${site}: ${label}`);
    }
    assert.ok(collect(pages, navLinks).size >= 3, `${site}: navigation links were found`);
  });

  test(`${site}: the skip link, the site name, and (hotel, taxi) the Help link say the same on every page`, () => {
    const pages = pagesOf(site);
    const one = [
      ["skip link", once(/<a class="skip" href="#main">([^<]+)<\/a>/g)],
      ["site name", once(/<a class="wordmark" href="index\.html">([^<]+)<\/a>/g)],
      ...(site === "steward" ? [] : [["Help link", once(/<a class="help-link" href="help\.html"[^>]*>([^<]+)<\/a>/g)]]),
    ];
    for (const [label, find] of one) {
      const names = collect(pages, find);
      assert.equal(names.size, 1, `${site}: the ${label} is found`);
      assert.deepEqual(disagreements(names), [], `${site}: ${label}`);
      const [seen] = names.values();
      assert.equal([...seen.values()].flat().length, pages.length, `${site}: the ${label} is on every page`);
    }
  });
}

test("the check itself finds two names for one thing (negative control)", () => {
  const pages = [
    ["a.html", '<nav aria-label="Main"><ul><li><a href="rooms.html">Rooms</a></li></ul></nav><label for="n">Nights</label><input id="n" name="nights">'],
    ["b.html", '<nav aria-label="Main"><ul><li><a href="rooms.html">Our rooms</a></li></ul></nav><label for="n">How many nights?</label><input id="n" name="nights">'],
  ];
  assert.equal(disagreements(collect(pages, navLinks)).length, 1);
  assert.equal(disagreements(collect(pages, fields)).length, 1);
  assert.deepEqual(disagreements(collect(pages.slice(0, 1), navLinks)), []);
});
