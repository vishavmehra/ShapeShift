// The original pages' floor (docs/accessibility.md 9E; tracker T-745, T-364), the rows no other test pins: visible focus, reflow
// rules in the stylesheets, and an error summary on every page that has a form. The rest of the floor has its own tests:
//   skip link, landmarks, headings, labels   test/pages.test.js (hotel, taxi), test/steward-floor.test.mjs (Steward)
//   contrast tokens                          test/contrast.test.js (hotel, taxi), sites/steward/test/contrast.test.mjs
//   holds warned                             test/hold-watch.test.mjs, tests/e2e/hotel-hold-watch.spec.ts
//   axe 0 / 0 and 320 px                     tests/e2e/originals-axe.spec.ts, tests/e2e/zoom.spec.ts
// This file reads the stylesheets of all three sites, as ways.test.mjs reads the pages of two. Pure text, no browser:
// it cannot prove a layout, it stops the rules that make one reflow from being taken out.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

const SITES = ["hotel", "taxi", "steward"];
const dir = (site) => fileURLToPath(new URL(`../../${site}/`, import.meta.url));
const stripComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, "");
const sheets = (site) => readdirSync(`${dir(site)}css`).filter((f) => f.endsWith(".css")).map((f) => [f, stripComments(readFileSync(`${dir(site)}css/${f}`, "utf8"))]);

for (const site of SITES) {
  test(`${site}: focus is always visible, and the skip link shows when it has focus (2.4.7, 2.4.11)`, () => {
    const css = Object.fromEntries(sheets(site))["site.css"];
    assert.match(css, /(^|\n):focus-visible \{ outline: 3px solid var\(--focus\); outline-offset: 3px; \}/, "one outline for every focusable thing");
    assert.match(css, /\.skip:focus \{ top: 0\.75rem; \}/, "the skip link comes on screen when it has focus");
    for (const [file, text] of sheets(site)) {
      assert.doesNotMatch(text, /outline\s*:\s*(none|0)\s*[;}!]/, `${site}/css/${file}: a rule removes the focus outline`);
    }
  });

  test(`${site}: the rules that make the page reflow at 320 px with the text at 200% are in place (1.4.10 with 1.4.4)`, () => {
    const css = Object.fromEntries(sheets(site))["site.css"];
    assert.match(css, /\.wrap \{ width: min\(100% - 2rem, \d+rem\); margin-inline: auto; \}/, "the column is the window less 2rem, and 2rem follows the text size");
    assert.match(css, /\.wordmark, #main, \.site-header, \.site-footer \{ overflow-wrap: anywhere; \}/, "a long word breaks instead of lying past the edge");
    for (const [file, text] of sheets(site)) {
      // A column that cannot be narrower than its content (or than N rem, which doubles with the text) forces the page wide.
      assert.doesNotMatch(text, /minmax\(\s*[\d.]+rem\s*,\s*[\d.]*fr\s*\)/, `${site}/css/${file}: a column with a fixed minimum; use minmax(min(100%, Nrem), 1fr)`);
      assert.doesNotMatch(text, /grid-template-columns\s*:[^;}]*(^|[\s:])1fr\s*[;}]/, `${site}/css/${file}: a bare 1fr track; use minmax(0, 1fr)`);
      assert.doesNotMatch(text, /[^-]width\s*:\s*\d+px/, `${site}/css/${file}: a width in px does not follow the text size`);
    }
  });

  test(`${site}: motion is switched off under prefers-reduced-motion, and forced colours get a focus colour (2.3.3, 1.4.11)`, () => {
    const css = Object.fromEntries(sheets(site))["site.css"];
    assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\s*\*, \*::before, \*::after \{ animation: none !important; transition: none !important; scroll-behavior: auto !important; \}/);
    assert.match(css, /@media \(forced-colors: active\) \{[\s\S]*:focus-visible \{ outline: 3px solid Highlight; \}/);
  });
}

// Hotel and taxi: a form that fails says so in words (3.3.1): the error summary is on every page that has a form, hidden until a fail, with a heading
// and a place to take focus. The words and the field notes come from js/ui.js and the copy table (pages.test.js, copy tests); the browser side is
// tests/e2e/hotel-original-booking.spec.ts and taxi-states-axe.spec.ts.
for (const site of ["hotel", "taxi"]) {
  test(`${site}: every page with a form has a hidden error summary with a heading, and the summary comes before the form`, () => {
    const pages = readdirSync(dir(site)).filter((f) => f.endsWith(".html"));
    let withForm = 0;
    for (const file of pages) {
      const html = readFileSync(dir(site) + file, "utf8");
      if (!html.includes("<form")) continue;
      withForm += 1;
      const summary = html.match(/<section class="error-summary"([^>]*)>\s*<h2 id="([^"]+)"/);
      assert.ok(summary, `${file}: has a form and no error summary`);
      assert.match(summary[1], /tabindex="-1"/, `${file}: the summary can take focus`);
      assert.match(summary[1], new RegExp(`aria-labelledby="${summary[2]}"`), `${file}: named by its heading`);
      assert.match(summary[1], /\shidden\b/, `${file}: hidden until a form fails`);
      assert.ok(html.indexOf('class="error-summary"') < html.indexOf("<form"), `${file}: the summary comes before the first form`);
    }
    assert.ok(withForm >= 3, `${site}: pages with a form were found`);
  });

  test(`${site}: an invalid field is marked by more than its colour (1.4.1), and the error summary has a border and a heading as well as colour`, () => {
    const css = readFileSync(`${dir(site)}css/site.css`, "utf8");
    assert.match(css, /\[aria-invalid="true"\] \{ border-color: var\(--danger\); box-shadow: 0 0 0 1px var\(--danger\); \}/, "a second ring as well as a colour");
    assert.match(css, /\.error-summary \{[^}]*border: 0\.25rem solid var\(--danger\)/, "a thick border, not only a colour");
    const ui = readFileSync(`${dir(site)}js/ui.js`, "utf8");
    assert.match(ui, /aria-invalid/, "the script marks the field");
    assert.match(ui, /field-error/, "and writes a note beside it");
  });
}

// Skip link, landmarks, headings (9E rows 1 and 2) on the pages pages.test.js does not render: the hotel's and the taxi's static pages
// (accessibility, conformance, licences, privacy). The generated pages have the full checks in pages.test.js; the Steward's are in
// sites/steward/test/steward-floor.test.mjs.
for (const site of ["hotel", "taxi"]) {
  test(`${site}: every static page has a skip link first, one h1, one header, main and footer, headings in order, and no unlabelled field`, () => {
    const generated = new Set(["index", "rooms", "book", "review", "confirmation", "find-booking", "help", "booking", "quote"]);
    const pages = readdirSync(dir(site)).filter((f) => f.endsWith(".html") && !generated.has(f.replace(/\.html$/, "")) && !f.startsWith("room-"));
    assert.deepEqual(pages.sort(), ["accessibility.html", "conformance.html", "licenses.html", "privacy.html"], `${site}: the static pages`);
    for (const file of pages) {
      const html = readFileSync(dir(site) + file, "utf8");
      assert.match(html, /<html lang="en-IN">/, file);
      // The evidence pages are static on purpose: tests/e2e/public-pages.spec.ts asserts no script is requested, and hotel/src/layout.js leaves
      // js/shaped-slot.js off pages that load css/public.css (tools/build-conformance.mjs --check fails if they differ).
      assert.doesNotMatch(html, /<script\b/, `${file}: a static evidence page loads no script`);
      assert.equal(html.match(/<h1[\s>]/g)?.length, 1, `${file}: exactly one h1`);
      for (const tag of ["<header", "<main", "<footer"]) assert.equal(html.split(tag).length - 1, 1, `${file}: one ${tag}`);
      assert.match(html, /<main id="main"[^>]*tabindex="-1"/, `${file}: the skip link has a target that takes focus`);
      assert.match(html, /<a class="skip" href="#main">/, `${file}: a skip link to the main content`);
      assert.ok(html.indexOf('class="skip"') > 0 && html.indexOf('class="skip"') < html.indexOf("<header"), `${file}: skip link first`);
      const levels = [...html.matchAll(/<h([1-6])[\s>]/g)].map((m) => Number(m[1]));
      levels.forEach((level, i) => assert.ok(i === 0 ? level === 1 : level <= levels[i - 1] + 1, `${file}: h${level} after h${levels[i - 1]}`));
      for (const [tag] of html.matchAll(/<(?:input|select|textarea)\b[^>]*>/g)) {
        const id = tag.match(/\sid="([^"]*)"/)?.[1];
        assert.ok(id && html.includes(`<label for="${id}">`), `${file}: a field without a visible label: ${tag}`);
      }
    }
  });
}
