// The listed sites: data/peers.json is the one list, and everything that names a site agrees with it.
// The hotel, the taxi service and (D-152) the rental listing. The network calls them by exact URL; the manifest's allowed_peers, the consent
// card's labels, the glossary, the copy and the CSP all follow the list. peer_policy stays closed.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { readJson, siteDir } from "./harness.mjs";

const peersFile = readJson("data/peers.json");
const { peers } = peersFile;
const manifest = readJson("agent-manifest.json");
const network = readJson("steward.network.json");
const glossary = readJson("glossary.json");
const copy = readJson("copy/en.json");
const siteOf = (id) => join(siteDir, "..", id);
const originOf = (peer) => peer.origin;
const urlOf = (peer) => `${originOf(peer)}/${peer.network}`;

const LISTING = "https://shapeshift-listing.vercel.app"; // D-152: its own Vercel project, not one of ours on Cloudflare
const listing = JSON.parse(readFileSync(join(siteDir, "test", "fixtures", "listing-agent-manifest.json"), "utf8"));

test("the list is the hotel, the taxi service and the rental listing, each a bare https production origin, and the Steward has its own (D-134, D-152)", () => {
  assert.deepEqual(peers.map((p) => [p.id, p.network]), [["hotel", "seabreeze_hotel"], ["taxi", "harbour_taxis"], ["listing", "listing_assistant"]]);
  for (const origin of [peersFile.self, ...peers.filter((p) => p.id !== "listing").map(originOf)]) assert.match(origin, /^https:\/\/[a-z0-9-]+\.pages\.dev$/, origin);
  assert.equal(peers.find((p) => p.id === "listing").origin, LISTING);
  assert.equal(new Set([peersFile.self, ...peers.map(originOf)]).size, peers.length + 1, "two sites share an origin");
  assert.deepEqual(Object.keys(peers[0]).sort(), ["id", "network", "nameId", "origin"].sort(), "no local origin or mode field");
});

test("each listed site's network name is the one that site's own manifest publishes (the listing's is the recorded fixture, not the live site)", () => {
  assert.equal(listing.networks[0].name, peers.find((p) => p.id === "listing").network);
  assert.deepEqual(listing.linking.exports.map((e) => e.url), [peers.find((p) => p.id === "listing").network]);
  for (const peer of peers.filter((p) => p.id !== "listing")) {
    const theirs = JSON.parse(readFileSync(join(siteOf(peer.id), "agent-manifest.json"), "utf8"));
    assert.equal(theirs.networks[0].name, peer.network, peer.id);
    assert.ok(existsSync(join(siteOf(peer.id), `${peer.network}.network.json`)), `${peer.id} publishes its network`);
  }
});

test("the Steward calls each site by its exact URL, labels it for the consent card, and allows exactly those origins", () => {
  const steward = network.tools.find((agent) => agent.name === "steward_assistant");
  assert.deepEqual(steward.tools.filter((ref) => /^https?:\/\//.test(ref)), peers.map(urlOf));
  assert.deepEqual(network.link_labels, Object.fromEntries(peers.map((p) => [urlOf(p), glossary.names[p.nameId].en])));
  assert.deepEqual(manifest.allowed_peers, peers.map(originOf));
});

test("the listing shares only reads through its bridge, so the Steward can ask it but never reserve or cancel on it (D-152, privacy: Steward cannot book)", () => {
  assert.ok(listing.bridge_shared_reads.length > 0);
  for (const name of ["reserve", "cancel_reservation"]) {
    assert.ok(!listing.bridge_shared_reads.includes(name), `${name} must not be shared`);
    assert.ok(listing.bridge_never_shared.includes(name), `${name} is recorded as never shared`);
  }
  assert.deepEqual(listing.allowed_peers, [], "the listing calls no one");
});

test("peer_policy stays closed: no other origin is called, and none is denied by a list that could be bypassed", () => {
  assert.equal(manifest.peer_policy.mode, "closed");
  assert.deepEqual(manifest.peer_policy.deny_origins, []);
});

test("every listed site has a name in the glossary and a one-line offer in the copy", () => {
  for (const peer of peers) {
    assert.ok(glossary.names[peer.nameId]?.en, `${peer.id} has no glossary name`);
    assert.ok(copy[`sites.${peer.id}.offers`]?.text, `${peer.id} has no sites.${peer.id}.offers copy`);
  }
  assert.equal(glossary.names.taxi.en, "Harbour Taxis");
});

test("the page's CSP and frame list follow the same origins", () => {
  const headers = readFileSync(join(siteDir, "_headers"), "utf8");
  const page = headers.split("\n").find((line) => /Content-Security-Policy: default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src/.test(line));
  const directive = (name) => page.replace(/^.*?Policy: /, "").split(";").map((p) => p.trim().split(/\s+/)).find(([n]) => n === name).slice(1);
  for (const peer of peers) {
    assert.ok(directive("connect-src").includes(originOf(peer)), `${peer.id} not in connect-src`);
    assert.ok(directive("frame-src").includes(originOf(peer)), `${peer.id} not in frame-src (the bridge loads in a hidden frame)`);
  }
});
