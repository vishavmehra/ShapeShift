// The asset checklist (docs/assets.md A-03 to A-06, 9C; tracker T-750 to T-752, T-759, T-760, T-762 to T-764): each asset exists, is inside its size
// budget, carries no script or outside address, has its licence row, and the pages name the favicon and the share image with alt text.
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const bytes = (path) => readFileSync(root + path);
const size = (path) => statSync(root + path).size;
const png = (path) => ({ width: bytes(path).readUInt32BE(16), height: bytes(path).readUInt32BE(20), signature: bytes(path).subarray(0, 8).toString("hex") });
const licences = readFileSync(root + "assets/LICENSES.txt", "utf8");
const SITES = ["hotel", "taxi"];
const SVGS = [
  ...SITES.map((site) => [`sites/${site}/favicon.svg`, 4096]),
  ["sites/taxi/img/vehicle-standard.svg", 6144],
  ["sites/taxi/img/vehicle-stepfree.svg", 6144],
  ["assets/wordmark.svg", 3072],
];

for (const [path, budget] of SVGS) {
  test(`${path}: inside ${budget} bytes, no script, no outside address, no font text`, () => {
    const svg = bytes(path).toString("utf8");
    assert.ok(size(path) <= budget, `${size(path)} bytes`);
    assert.doesNotMatch(svg, /<script|\son[a-z]+=|https?:\/\/(?!www\.w3\.org\/2000\/svg)|<text\b|<image\b/);
  });
}

test("the wordmark is paths with SHAPESHIFT as its text fallback", () => {
  const svg = bytes("assets/wordmark.svg").toString("utf8");
  assert.match(svg, /<title id="t">SHAPESHIFT<\/title>/);
  assert.equal((svg.match(/<path\b/g) ?? []).length, "SHAPESHIFT".length);
});

for (const site of SITES) {
  test(`${site}: favicon is 32 by 32 PNG within 4 KB, the share image is 1200 by 630 within 150 KB`, () => {
    assert.deepEqual(png(`sites/${site}/favicon-32.png`), { width: 32, height: 32, signature: "89504e470d0a1a0a" });
    assert.ok(size(`sites/${site}/favicon-32.png`) <= 4096);
    assert.deepEqual(png(`sites/${site}/og.png`), { width: 1200, height: 630, signature: "89504e470d0a1a0a" });
    assert.ok(size(`sites/${site}/og.png`) <= 150 * 1024, `${size(`sites/${site}/og.png`)} bytes`);
  });

  test(`${site}: every page names the favicon and the share image, with alt text from the copy table`, () => {
    const copy = JSON.parse(readFileSync(`${root}sites/${site}/copy/en.json`, "utf8"));
    const html = bytes(`sites/${site}/index.html`).toString("utf8");
    assert.match(html, /<link rel="icon" href="favicon-32\.png" type="image\/png" sizes="32x32">/);
    assert.match(html, new RegExp(`<meta property="og:image" content="https://shapeshift-${site}\\.pages\\.dev/og\\.png">`));
    assert.match(html, /<meta property="og:image:width" content="1200">[\s\S]*<meta property="og:image:height" content="630">/);
    assert.ok(copy["meta.og.alt"].text.length > 10);
    assert.ok(html.includes(`<meta property="og:image:alt" content="${copy["meta.og.alt"].text}">`));
  });
}

test("every asset file has a row in assets/LICENSES.txt", () => {
  for (const name of ["vehicle-standard.svg", "vehicle-stepfree.svg", "favicon-32.png", "og.png", "wordmark.svg", "make-site-assets.mjs", "sites/examples"]) {
    assert.ok(licences.includes(name), `${name} has no licence row`);
  }
});
