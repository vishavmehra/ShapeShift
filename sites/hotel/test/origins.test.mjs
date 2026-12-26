// T-736 and T-739: the committed files of the hotel and the taxi carry production origins only, and those origins are the
// ones the deploy files and the Steward's directory name. A local run swaps them for ports when it serves a file
// (tools/lib/dev-origins.mjs, D-134), so nothing local is ever committed. The steward's own scan (steward/test/dev-origins.test.mjs)
// covers every site; this one pins the two sites this builder owns and the pairings the scan cannot see.
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const sites = fileURLToPath(new URL("../../", import.meta.url));
const root = join(sites, "..");
const read = (...parts) => readFileSync(join(...parts), "utf8");
const peers = JSON.parse(read(sites, "steward/data/peers.json"));
const origin = { steward: peers.self, ...Object.fromEntries(peers.peers.map((p) => [p.id, p.origin])) };
const LISTING = "https://shapeshift-listing.vercel.app"; // the Vercel-hosted listing site reaches the hotel's proxy (D-141)

const SKIP = new Set(["runtime", "test", "node_modules", "licenses", "models"]); // runtime: byte-identical upstream; licenses: legal text
const TEXT = /\.(html|js|mjs|json|css|svg|hocon|txt)$/;
function* files(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP.has(entry.name)) yield* files(join(dir, entry.name));
    } else if (TEXT.test(entry.name) || entry.name === "_headers") yield join(dir, entry.name);
  }
}

test("every origin is https and the three are the ones the deploy files name", () => {
  // The listing is its own Vercel project (D-152), not one of ours on Cloudflare Pages.
  for (const [id, value] of Object.entries(origin)) assert.match(value, id === "listing" ? /^https:\/\/[a-z0-9-]+\.vercel\.app$/ : /^https:\/\/[a-z0-9-]+\.pages\.dev$/);
  for (const site of ["hotel", "taxi", "steward"]) {
    const toml = read(root, "deploy/pages", `${site}.toml`);
    const listed = toml.match(/^SS_SITE_ORIGINS = "([^"]*)"/m)[1].split(",");
    assert.ok(listed.includes(origin[site]), `${site}.toml allows its own origin`);
    assert.deepEqual(listed.filter((o) => o !== origin[site]), site === "hotel" ? [LISTING] : [], `${site}.toml allows no one else`);
  }
});

for (const site of ["hotel", "taxi"]) {
  test(`${site}: the bridge lets exactly the Steward's production origin call it`, () => {
    assert.match(read(sites, site, "bridge/bridge-actions.js"), new RegExp(`export const CALLERS = \\["${origin.steward}"\\];`));
  });

  test(`${site}: no committed file names localhost, 127.0.0.1 or a plain http:// origin, and _headers names no site origin but its own`, () => {
    const found = [];
    for (const file of files(join(sites, site))) {
      read(file).split("\n").forEach((line, index) => {
        if (/localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|http:\/\/(?!www\.w3\.org\/|mozilla\.org\/MPL\/)/i.test(line)) found.push(`${file.slice(sites.length)}:${index + 1}`);
      });
    }
    assert.deepEqual(found, []);
    const headers = read(sites, site, "_headers");
    for (const other of Object.entries(origin).filter(([id]) => id !== site && id !== "steward")) {
      assert.ok(!headers.includes(other[1]), `${site}/_headers must not name the ${other[0]} origin`);
    }
  });
}

// T-736, the pairs the tests above leave out. peers.json is the one list; every other place that names an origin must agree with it.
test("the hotel's allowed listing origin is the listing's origin in peers.json", () => {
  assert.equal(origin.listing, LISTING);
});

for (const site of ["hotel", "taxi"]) {
  test(`${site}: data/origin.json and the share image of every page, static ones too, name the site's own production origin`, () => {
    assert.deepEqual(JSON.parse(read(sites, site, "data/origin.json")), { origin: origin[site] });
    const pages = readdirSync(join(sites, site)).filter((file) => file.endsWith(".html"));
    assert.ok(pages.length >= 4, `${site}: pages were found`);
    for (const file of pages) {
      const image = read(sites, site, file).match(/<meta property="og:image" content="([^"]+)"/)?.[1];
      assert.equal(image, `${origin[site]}/og.png`, `${site}/${file}`);
    }
  });

  test(`${site}: the conformance data and page list the Steward's peers exactly as peers.json does`, () => {
    const listed = peers.peers.map((p) => p.origin);
    const steward = JSON.parse(read(sites, site, "data/conformance.json")).sites.find((entry) => entry.network === "steward");
    assert.deepEqual(steward.peers, listed, `${site}/data/conformance.json`);
    assert.ok(read(sites, site, "conformance.html").includes(listed.join(", ")), `${site}/conformance.html lists the peers in the same order`);
  });
}

test("every shapeshift-* host any committed file of the three sites names is one of the four in peers.json (a typo would point a bridge or a link at a site that is not ours)", () => {
  const known = new Set(Object.values(origin).map((value) => new URL(value).host));
  assert.equal(known.size, 4, "the Steward, the hotel, the taxi and the listing");
  const found = [];
  for (const site of ["hotel", "taxi", "steward"]) {
    for (const file of files(join(sites, site))) {
      for (const [host] of read(file).matchAll(/shapeshift-[a-z0-9-]+\.(?:pages\.dev|vercel\.app)/g)) {
        if (!known.has(host)) found.push(`${file.slice(sites.length)}: ${host}`);
      }
    }
  }
  assert.deepEqual(found, []);
});

// W-LISTING (D-141): the listing relay is copied into a repository this tree does not hold, so what can be checked here is that its notes
// name the hotel's production origin as the proxy it calls, and that its three wire names are the ones the proxy reads.
test("the listing relay calls the hotel's proxy, and its header and cookie names are the proxy's", () => {
  const notes = read(root, "deploy/listing/apply.txt");
  assert.ok(new RegExp(`SS_PROXY_ORIGIN\\s+${origin.hotel.replaceAll(".", "\\.")}\\s`).test(notes), "apply.txt names the hotel origin as SS_PROXY_ORIGIN");
  assert.ok(notes.includes(LISTING), "apply.txt names the listing origin the hotel allows");
  const route = read(root, "deploy/listing/app/api/llm/v1/[...path]/route.ts");
  const config = read(root, "packages/proxy/src/config.ts");
  for (const name of ["x-ss-relay-secret", "x-ss-client-ip"]) assert.ok(route.includes(`'${name}'`) && config.includes(`'${name}'`), `${name} in the relay and in the proxy`);
  assert.ok(route.includes("const SESSION_COOKIE = 'ss_sid'") && config.includes("COOKIE_NAME = 'ss_sid'"), "the session cookie name");
});
