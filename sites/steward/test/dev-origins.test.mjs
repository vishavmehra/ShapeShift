// D-134: no committed or deployed site file names a local or plain-http origin. The files carry production
// origins (data/peers.json); a local run swaps them for this machine's ports when it serves a file
// (tools/lib/dev-origins.mjs). This scan covers every site, so one site cannot slip a dev origin in.
// Left out: runtime/ (the vendored reference runtime, byte-identical to the pinned commit and hash-checked),
// test/ (tests are not deployed and simulate local runs), and node_modules / .wrangler. Also left out: a folder that
// ignores itself (a .gitignore holding only `*`, as sites/hotel/shapeshift/models/ has): it is downloaded build
// output (the vendored MediaPipe wasm), never committed, and its comments name URLs that are not origins we use.
// Verbatim licence texts (*/licenses/*.txt, THIRD_PARTY.txt, LICENSES.txt) must keep their own http:// addresses word for
// word, so they are exempt from the plain-http rule only: a local origin in one of them still fails.
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { isTextFile, localPairs, localize, localizeTree, prodOrigins } from "../../../tools/lib/dev-origins.mjs";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";

const sitesDir = fileURLToPath(new URL("../../", import.meta.url));
const SKIP = new Set(["runtime", "test", "node_modules", ".wrangler", ".git"]);
/** A local origin: never allowed anywhere, in a licence text too. `:878x` is the e2e ports (tests/support/sites.ts). */
const LOCAL = /localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|:878\d\b/i;
/** A plain http:// address, except two links that are text, not origins: the XML namespace and axe's licence line. */
const PLAIN_HTTP = /http:\/\/(?!www\.w3\.org\/|mozilla\.org\/MPL\/)/i;
/** A verbatim licence text: its addresses are the licence's own words. Paths use "/" here. */
export const isLicenceText = (path) => /(^|\/)licenses\/[^/]+\.txt$/i.test(path) || /(^|\/)(THIRD_PARTY|LICENSES)\.txt$/i.test(path);
/** The lines of a file that break the rule, as "line: text". `path` is relative to sites/, with "/" separators. */
export function devOriginLines(path, text) {
  const rule = isLicenceText(path) ? LOCAL : { test: (line) => LOCAL.test(line) || PLAIN_HTTP.test(line) };
  return text.split("\n").flatMap((line, index) => (rule.test(line) ? [`${index + 1}: ${line.trim().slice(0, 100)}`] : []));
}

const ignoresItself = (dir) => existsSync(join(dir, ".gitignore")) && readFileSync(join(dir, ".gitignore"), "utf8").split(/\r?\n/).filter((line) => line.trim() !== "" && !line.startsWith("#")).join() === "*";

function* files(dir) {
  if (ignoresItself(dir)) return;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP.has(entry.name)) yield* files(join(dir, entry.name));
    } else if (isTextFile(entry.name)) yield join(dir, entry.name);
  }
}
const sites = readdirSync(sitesDir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && existsSync(join(sitesDir, entry.name, "agent-manifest.json")))
  .map((entry) => entry.name);

test("the scan covers the three sites", () => {
  assert.deepEqual(sites.sort(), ["hotel", "steward", "taxi"]);
});

test("no site file, committed or deployed, names localhost, 127.0.0.1 or a plain http:// origin", () => {
  const found = [];
  for (const site of sites) {
    for (const file of files(join(sitesDir, site))) {
      const path = file.slice(sitesDir.length).replaceAll("\\", "/");
      for (const hit of devOriginLines(path, readFileSync(file, "utf8"))) found.push(`${path}:${hit}`);
    }
  }
  assert.deepEqual(found, [], "a dev origin reached a site file (D-134)");
});

test("a verbatim licence text keeps its http:// addresses, but a local origin in it still fails", () => {
  const licence = "Licensed under the Apache License, Version 2.0\n  http://www.apache.org/licenses/LICENSE-2.0\n";
  // positive: the licence's own address passes in each licence-text file, and fails in any other file
  for (const path of ["hotel/licenses/THIRD_PARTY.txt", "taxi/licenses/apache-2.0.txt", "steward/THIRD_PARTY.txt", "hotel/LICENSES.txt"]) {
    assert.equal(isLicenceText(path), true, path);
    assert.deepEqual(devOriginLines(path, licence), [], path);
  }
  for (const path of ["hotel/js/site.js", "hotel/notes.txt", "hotel/licenses/readme.md"]) {
    assert.equal(devOriginLines(path, licence).length, 1, `${path}: a plain http:// address is still refused outside a licence text`);
  }
  // negative: a local origin in a licence text fails, whichever way it is written
  for (const origin of ["http://localhost:3000/", "https://127.0.0.1/x", "see 0.0.0.0", "https://example.test:8782/", "[::1]"]) {
    assert.equal(devOriginLines("hotel/licenses/THIRD_PARTY.txt", `${licence}${origin}\n`).length, 1, origin);
  }
});

test("the production origins are one list: the Steward's own and each peer's, all https", () => {
  const prod = prodOrigins();
  assert.deepEqual(Object.keys(prod).sort(), ["hotel", "listing", "steward", "taxi"]);
  for (const origin of Object.values(prod)) assert.match(origin, /^https:\/\//);
  assert.match(readFileSync(join(sitesDir, "hotel/bridge/bridge-actions.js"), "utf8"), new RegExp(`CALLERS = \\["${prod.steward}"\\]`));
  assert.match(readFileSync(join(sitesDir, "taxi/bridge/bridge-actions.js"), "utf8"), new RegExp(`CALLERS = \\["${prod.steward}"\\]`));
});

test("a local run swaps each production origin for its port, and only those", () => {
  const pairs = localPairs({ hotel: 8881, taxi: 8882, steward: 8883 });
  const prod = prodOrigins();
  assert.deepEqual(pairs, [[prod.hotel, "http://localhost:8881"], [prod.taxi, "http://localhost:8882"], [prod.steward, "http://localhost:8883"]]);
  const text = `{"a":"${prod.hotel}/seabreeze_hotel","b":["${prod.steward}"],"c":"https://api.otari.ai","d":"${prod.taxi}"}`;
  assert.equal(localize(text, pairs), `{"a":"http://localhost:8881/seabreeze_hotel","b":["http://localhost:8883"],"c":"https://api.otari.ai","d":"http://localhost:8882"}`);
  assert.throws(() => localPairs({ spa: 1 }), /no production origin for site "spa"/);
});

test("a copied folder is rewritten in place for text files only, and the repository's own files are untouched", () => {
  const prod = prodOrigins();
  const dir = mkdtempSync(join(tmpdir(), "ss-dev-origins-"));
  try {
    mkdirSync(join(dir, "bridge"));
    writeFileSync(join(dir, "_headers"), `connect-src ${prod.hotel}\n`);
    writeFileSync(join(dir, "bridge/x.js"), `export const CALLERS = ["${prod.steward}"];\n`);
    writeFileSync(join(dir, "pic.png"), Buffer.from(prod.hotel)); // not a text file: left alone
    localizeTree(dir, localPairs({ hotel: 9500, taxi: 9501, steward: 9502 }));
    assert.equal(readFileSync(join(dir, "_headers"), "utf8"), "connect-src http://localhost:9500\n");
    assert.match(readFileSync(join(dir, "bridge/x.js"), "utf8"), /"http:\/\/localhost:9502"/);
    assert.equal(readFileSync(join(dir, "pic.png"), "utf8"), prod.hotel);
    assert.doesNotMatch(readFileSync(join(sitesDir, "steward/_headers"), "utf8"), /localhost/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
