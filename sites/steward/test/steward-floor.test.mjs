// The Steward's pages meet the same floor as the hotel's and the taxi's (docs/accessibility.md 9E; tracker T-745): a skip link first,
// landmarks, one h1, headings that do not skip a level, a visible label on every field, no inline script, style or handler, and no
// third-party origin. Static checks: they do not replace axe or a screen reader (sites/hotel/test/pages.test.js has the hotel's).
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

const dir = fileURLToPath(new URL("../", import.meta.url));
const pages = readdirSync(dir).filter((file) => file.endsWith(".html"));
const read = (file) => readFileSync(dir + file, "utf8");

test("the Steward has its pages, each with its own title, language, one h1, landmarks and a skip link first", () => {
  assert.deepEqual([...pages].sort(), ["index.html", "privacy.html"]);
  const titles = new Set();
  for (const file of pages) {
    const html = read(file);
    assert.match(html, /<html lang="en-IN">/, file);
    const title = html.match(/<title>([^<]+)<\/title>/)?.[1];
    assert.ok(title && !titles.has(title), `${file} needs its own title`);
    titles.add(title);
    assert.equal(html.match(/<h1[\s>]/g)?.length, 1, `${file}: exactly one h1`);
    for (const tag of ["<header", "<main", "<footer"]) assert.equal(html.split(tag).length - 1, 1, `${file}: one ${tag}`);
    assert.match(html, /<nav aria-label="[^"]+">/, `${file}: the navigation is named`);
    assert.match(html, /<main id="main"[^>]*tabindex="-1"/, `${file}: the skip link has a target that takes focus`);
    assert.ok(html.indexOf('class="skip"') > 0 && html.indexOf('class="skip"') < html.indexOf("<header"), `${file}: skip link first`);
    assert.equal(html.match(/aria-current="page"/g)?.length ?? 0, 1, `${file}: one current page`);
  }
});

test("headings never skip a level, ids are unique, and every field has a visible label", () => {
  for (const file of pages) {
    const html = read(file);
    const levels = [...html.matchAll(/<h([1-6])[\s>]/g)].map((m) => Number(m[1]));
    levels.forEach((level, i) => assert.ok(i === 0 ? level === 1 : level <= levels[i - 1] + 1, `${file}: h${level} after h${levels[i - 1]}`));
    const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
    assert.equal(new Set(ids).size, ids.length, `${file}: duplicate id`);
    for (const [tag] of html.matchAll(/<(input|select|textarea)\b[^>]*>/g)) {
      const id = tag.match(/\sid="([^"]*)"/)?.[1];
      assert.ok(id, `${file}: field without id`);
      assert.match(html, new RegExp(`<label for="${id}">[^<]+</label>`), `${file}: ${id} has no visible label`);
    }
    for (const [, ref] of html.matchAll(/aria-(?:labelledby|describedby)="([^"]+)"/g)) {
      for (const id of ref.split(" ")) assert.ok(ids.includes(id), `${file}: aria reference ${id}`);
    }
  }
});

test("links, styles and scripts resolve; no third-party origin, inline script, inline style or handler", () => {
  for (const file of pages) {
    const html = read(file);
    for (const [, href] of html.matchAll(/<a [^>]*href="([^"]+)"/g)) {
      if (!href.startsWith("#") && !/^https?:\/\//.test(href)) assert.ok(existsSync(dir + href.split(/[?#]/)[0]), `${file}: link ${href}`);
    }
    for (const [, href] of html.matchAll(/<link [^>]*href="([^"]+)"/g)) assert.ok(existsSync(dir + href), `${file}: ${href}`);
    for (const [, src] of html.matchAll(/<script [^>]*src="([^"]+)"/g)) assert.ok(existsSync(dir + src), `${file}: ${src}`);
    assert.doesNotMatch(html, /<script(?![^>]*\ssrc=)/, `${file}: inline script`);
    assert.doesNotMatch(html, /\sstyle="|\son[a-z]+="|javascript:/, `${file}: inline style or handler`);
    for (const tag of html.matchAll(/<(?:script|link|img)\b[^>]*>/g)) {
      assert.doesNotMatch(tag[0], /(?:src|href)="(?:https?:)?\/\//, `${file}: a file from another origin: ${tag[0]}`);
    }
  }
});
