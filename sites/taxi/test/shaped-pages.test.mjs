// Lead decision Q11 (T-664, T-260, T-645): a visitor can open Site mode on the taxi. What the pages must carry for that, checked
// on the committed HTML and the glue's source: the one SHAPESHIFT script tag per page, the header slot, the chooser it points at,
// the kill switch, and the files the glue reads. The engine in a real browser is proven in the end-to-end suite.
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { FILES } from "../js/shaped-start.js";

const site = fileURLToPath(new URL("../", import.meta.url));
const read = (name) => readFileSync(site + name, "utf8");
const scriptsOf = (html) => [...html.matchAll(/<script\b[^>]*>/g)].map((tag) => tag[0]);
const srcOf = (tag) => tag.match(/\ssrc="([^"]+)"/)?.[1];

test("T-260: the home page adopts SHAPESHIFT with ONE script tag, js/shaped.js; every other original page with one, js/shaped-slot.js", () => {
  const home = scriptsOf(read("index.html")).map(srcOf);
  assert.deepEqual(home, ["js/request.js", "js/assistant.js", "js/shaped.js"], "the page's own two, then the one SHAPESHIFT tag");
  for (const file of ["quote.html", "booking.html", "help.html"]) {
    const tags = scriptsOf(read(file));
    assert.equal(tags.filter((tag) => /shaped/.test(srcOf(tag) ?? "")).map(srcOf).join(), "js/shaped-slot.js", `${file}: one SHAPESHIFT tag`);
    for (const tag of tags) assert.match(tag, /^<script type="module" src="js\/[a-z-]+\.js">$/, `${file}: a same-origin module, no inline code`);
  }
  assert.match(read("index.html"), /<script type="module" src="js\/shaped\.js"><\/script>/);
});

test("the evidence pages are static: no script at all, and the slot stays empty", () => {
  for (const file of ["conformance.html", "accessibility.html", "privacy.html", "licenses.html"]) {
    assert.deepEqual(scriptsOf(read(file)), [], `${file} loads no script`);
  }
});

test("every original page has the one empty header slot, pointing at the chooser on the home page, which is hidden until the script runs", () => {
  const pages = ["index.html", "quote.html", "booking.html", "help.html"];
  for (const file of pages) {
    const html = read(file);
    assert.equal(html.match(/<span class="header-slot" id="ss-header-slot" data-ss-slot="personalise" data-ss-chooser="index\.html#shaped"><\/span>/g)?.length, 1, file);
  }
  const home = read("index.html");
  assert.match(home, /<section id="shaped" class="shaped" aria-labelledby="shaped-h" hidden>/);
  assert.equal(home.match(/data-shaped-mode="/g)?.length, 3, "the three modes");
  assert.match(home, /<link rel="stylesheet" href="css\/shaped\.css">/);
});

test("the kill switch shows and loads nothing; a named fault loads the engine early only without the kill switch (T-544)", () => {
  const glue = read("js/shaped.js");
  const slot = read("js/shaped-slot.js");
  assert.match(glue, /if \(section && !isKilled\(location\.search\)\) wire\(section\)/);
  assert.match(glue, /if \(!isKilled\(location\.search\) && new URLSearchParams\(location\.search\)\.has\("ss_fault"\)\)/);
  assert.match(slot, /if \(!isKilled\(location\.search\)\) await start\(\)/);
  assert.doesNotMatch(slot, /shapeshift\/shapeshift\.(js|css)|import\(|from "\.\/shaped(-start)?\.js"/, "no engine and no booking glue on the other pages");
});

test("every file the glue reads exists beside the pages, or is made by the build (the engine folder is git-ignored)", () => {
  // tools/sites-build.mjs copies the engine into shapeshift/; `shapeshift sign` writes attest/records.json (none shipped: every screen is audited live).
  const names = Object.values(FILES).filter((value) => typeof value === "string" && !value.startsWith("shapeshift/") && value !== FILES.records);
  assert.deepEqual(names.sort(), ["css/site.css", "prompt-versions.json", "shapeshift-flows.json", "shapeshift-spec.json"]);
  for (const name of names) assert.ok(existsSync(site + name), `${name} is missing`);
  for (const language of FILES.otherLanguages) assert.ok(existsSync(site + FILES.languageSite(language)), `copy/${language}.json`);
  for (const name of ["build.json", "plans.json"]) assert.ok(existsSync(`${site}attest/${name}`), `attest/${name} (T-664: the searched layouts)`);
});

test("the glue's modules import only from js/ and the engine's own folder: no CDN, no third-party origin, no site code on the other site", () => {
  for (const file of readdirSync(site + "js").filter((name) => /^shaped|^prompt-label|^turn-tracker|^preset-param|^shapeshift-glue/.test(name))) {
    const source = read(`js/${file}`);
    assert.doesNotMatch(source, /https?:\/\//, `${file} names an origin`);
    for (const [, from] of source.matchAll(/(?:from|import\()\s*["']([^"']+)["']/g)) assert.match(from, /^\.\.?\//, `${file}: ${from}`);
  }
});

test("the taxi's engine files are served from its own origin: the page rules allow script and connect to self, the chunks' policy names, and /shapeshift/* sets no policy of its own", () => {
  const rules = read("_headers").split(/\n(?=\S)/).filter((block) => !block.startsWith("#"));
  const page = rules.find((block) => block.startsWith("/\n"));
  const csp = page.match(/Content-Security-Policy: (.+)/)[1];
  assert.match(csp, /script-src 'self' 'wasm-unsafe-eval'/);
  assert.match(csp, /connect-src 'self' /);
  assert.match(csp, /trusted-types [^;]*ss-audit-axe[^;]*ss-head[^;]*ss-voice/);
  assert.match(page, /Permissions-Policy: camera=\(self\), microphone=\(self\)/);
  const engine = rules.find((block) => block.startsWith("/shapeshift/*"));
  assert.doesNotMatch(engine, /Content-Security-Policy/, "a second policy would apply on top of the page's");
});
