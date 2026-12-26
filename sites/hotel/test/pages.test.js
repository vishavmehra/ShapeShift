// Static checks on the generated pages. These do not replace axe (phase B) or a screen reader;
// they catch the structural mistakes that axe would flag and the drift that tests cannot see.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { renderAll } from "../src/render.js";
import { loadContext } from "../src/context.js";
import { loadSite, siteDir } from "./load-site.js";

const ctx = loadContext();
const generated = renderAll(ctx);
const pages = Object.keys(generated);
const read = (file) => readFileSync(siteDir + file, "utf8");
const decode = (s) => s.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&quot;", '"').replaceAll("&#39;", "'").replaceAll("&amp;", "&");
const attr = (tag, name) => tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1];

test("the site has the eleven expected pages, and the committed HTML is not stale", () => {
  assert.deepEqual(pages.sort(), [
    "book.html", "confirmation.html", "find-booking.html", "index.html", "review.html", "rooms.html",
    "room-budget.html", "room-garden.html", "room-harbour.html", "room-seaview.html", "help.html",
  ].sort());
  for (const file of pages) assert.equal(read(file), generated[file], `${file} is stale: run node sites/hotel/src/render.js`);
});

test("each page has the basics: lang, unique title, one h1, landmarks, skip link first", () => {
  const titles = new Set();
  for (const file of pages) {
    const html = read(file);
    assert.match(html, /<html lang="en-IN">/, file);
    const title = html.match(/<title>([^<]+)<\/title>/)?.[1];
    assert.ok(title && !titles.has(title), `${file} needs its own title`);
    titles.add(title);
    assert.equal(html.match(/<h1[\s>]/g)?.length, 1, `${file}: exactly one h1`);
    for (const tag of ["<header", "<main", "<footer"]) assert.equal(html.split(tag).length - 1, 1, `${file}: one ${tag}`);
    assert.equal(html.match(/<nav /g)?.length, 2, `${file}: the main navigation and the footer links`);
    assert.equal(html.match(/<nav aria-label="[^"]+"/g)?.length, 2, `${file}: both navs are named`);
    assert.ok(html.indexOf('class="skip"') > 0 && html.indexOf('class="skip"') < html.indexOf("<header"), `${file}: skip link first`);
    assert.match(html, /<main id="main"/, file);
    assert.equal(html.match(/aria-current="page"/g)?.length ?? 0, ["index.html", "rooms.html", "find-booking.html", "help.html"].includes(file) ? 1 : 0, file);
  }
});

test("headings never skip a level", () => {
  for (const file of pages) {
    const levels = [...read(file).matchAll(/<h([1-6])[\s>]/g)].map((m) => Number(m[1]));
    levels.forEach((level, i) => assert.ok(i === 0 ? level === 1 : level <= levels[i - 1] + 1, `${file}: h${level} after h${levels[i - 1]}`));
  }
});

test("every field has a visible label, ids are unique, links and scripts resolve", () => {
  for (const file of pages) {
    const html = read(file);
    const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
    assert.equal(new Set(ids).size, ids.length, `${file}: duplicate id`);
    for (const [tag] of html.matchAll(/<(input|select|textarea)\b[^>]*>/g)) {
      const id = attr(tag, "id");
      assert.ok(id, `${file}: field without id`);
      assert.match(html, new RegExp(`<label for="${id}">[^<]+</label>`), `${file}: ${id} has no visible label`);
    }
    for (const [, href] of html.matchAll(/<a [^>]*href="([^"]+)"/g)) {
      if (href.startsWith("#")) assert.ok(ids.includes(href.slice(1)), `${file}: ${href}`);
      else assert.ok(existsSync(siteDir + href.split(/[?#]/)[0]), `${file}: link ${href}`);
    }
    for (const [, href] of html.matchAll(/<link [^>]*href="([^"]+)"/g)) assert.ok(existsSync(siteDir + href), `${file}: ${href}`);
    for (const [, src] of html.matchAll(/<script [^>]*src="([^"]+)"/g)) assert.ok(existsSync(siteDir + src), `${file}: ${src}`);
    for (const [, ref] of html.matchAll(/aria-(?:labelledby|describedby)="([^"]+)"/g)) {
      for (const id of ref.split(" ")) assert.ok(ids.includes(id), `${file}: aria reference ${id}`);
    }
  }
});

// Register R-6: the plain "Personalise this site" button. The home page loads js/shaped.js (chooser and button); every other generated page
// loads js/shaped-slot.js, a same-origin module (no inline script, so the CSP stays script-src 'self').
test("every page but the home page loads the Personalise button module once; the home page loads the chooser instead", () => {
  const slot = /<script type="module" src="js\/shaped-slot\.js"><\/script>/g;
  for (const file of pages) {
    const html = read(file);
    assert.equal(html.match(slot)?.length ?? 0, file === "index.html" ? 0 : 1, `${file}: js/shaped-slot.js`);
    assert.equal(/src="js\/shaped\.js"/.test(html), file === "index.html", `${file}: js/shaped.js only on the home page`);
  }
  assert.ok(existsSync(siteDir + "js/shaped-slot.js"), "the module exists");
});

test("no third-party origins, inline scripts, inline styles or handlers; svg art is hidden", () => {
  for (const file of pages) {
    const html = read(file);
    // The share image is addressed by the site's own production origin (a scraper needs an absolute URL); that is the one URL a page may name.
    const own = /<meta property="og:image" content="https:\/\/shapeshift-hotel\.pages\.dev\/og\.png">/;
    assert.doesNotMatch(html.replace(own, ""), /https?:\/\//, `${file}: external URL`);
    assert.doesNotMatch(html, /<script(?![^>]*\ssrc=)/, `${file}: inline script`);
    assert.doesNotMatch(html, /\sstyle="|\son[a-z]+="/, `${file}: inline style or handler`);
    // T-752: an image has an alt attribute ("" when decorative, because the words beside it say the same), its size, and a file in the site.
    for (const [tag] of html.matchAll(/<img\b[^>]*>/g)) {
      assert.match(tag, /\salt="/, `${file}: img without alt`);
      assert.match(tag, /\swidth="\d+"[^>]*\sheight="\d+"/, `${file}: img without width and height`);
      assert.ok(existsSync(new URL(`../${tag.match(/\ssrc="([^"]+)"/)[1]}`, import.meta.url)), `${file}: img file missing`);
    }
    for (const [tag] of html.matchAll(/<svg\b[^>]*>/g)) assert.match(tag, /aria-hidden="true"/, file);
  }
  for (const file of readdirSync(siteDir + "js").map((f) => `js/${f}`).concat("css/site.css")) {
    assert.doesNotMatch(read(file), /https?:\/\/(?!www\.w3\.org)|innerHTML|outerHTML|insertAdjacentHTML|@import|@font-face/, file);
  }
});

test("every visible string in the HTML comes from the copy table or glossary (content 3, CLAUDE 4.2)", () => {
  const { copy, glossary } = loadSite();
  const patterns = [];
  const add = (text) =>
    patterns.push(new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/⟦[A-Z]\d+⟧/g, ".+")}$`));
  for (const [key, entry] of Object.entries(copy)) if (key !== "meta") add(entry.text);
  Object.values(glossary.names).forEach((n) => add(n.en));
  Object.values(glossary.locked).forEach((n) => add(n.en));
  for (const file of pages) {
    const html = read(file);
    const texts = [...html.matchAll(/>([^<]+)</g)].map((m) => decode(m[1]).trim()).filter(Boolean);
    texts.push(...[...html.matchAll(/aria-label="([^"]+)"/g)].map((m) => decode(m[1])));
    for (const text of texts) {
      assert.ok(patterns.some((p) => p.test(text)) || /^\d+$/.test(text), `${file}: "${text}" is not from the copy table`);
    }
  }
});

test("every copy key used in code exists, and every placeholder is described by params", () => {
  const { copy } = loadSite();
  const files = readdirSync(siteDir + "js").map((f) => `js/${f}`).concat(readdirSync(siteDir + "src").map((f) => `src/${f}`));
  const used = new Set();
  for (const file of files) {
    for (const [, key] of read(file).matchAll(/\b(?:t|tn)\(\s*["']([^"']+)["']/g)) used.add(key);
    for (const [, key] of read(file).matchAll(/\bt\(\s*`([^`$]+)`/g)) used.add(key);
    for (const [, prefix, suffix] of read(file).matchAll(/\bt\(\s*`([^`$]*)\$\{[^}]+\}([^`]*)`/g)) {
      assert.ok(Object.keys(copy).some((k) => k.startsWith(prefix) && k.endsWith(suffix)), `${file}: no key like ${prefix}…${suffix}`);
    }
  }
  assert.ok(used.size > 40);
  for (const key of used) assert.ok(key in copy, `missing copy key: ${key}`);
  for (const [key, entry] of Object.entries(copy)) {
    if (key === "meta") continue;
    const tokens = new Set(entry.text.match(/⟦[A-Z]\d+⟧/g) ?? []);
    if (tokens.size) assert.equal(entry.params?.length, tokens.size, `${key}: params must list each placeholder`);
  }
});
