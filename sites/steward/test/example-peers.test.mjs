// T-136: the spec's example sites as Steward peers, at the same commit. They are listed here, in a fixture, and NOT in the
// production list (their Pages projects do not exist yet: scratchpad/integration/b3/example-peers.txt). What this proves without
// a browser: the fixture names exactly the example folders we hold, each folder publishes the named network, every file a peer
// run would fetch is the byte-for-byte copy sites/examples/MANIFEST.json records, that manifest and the fixture name the commit
// the runtime is pinned to, and nothing of the fixture reached the production wiring. Not covered: a browser run that serves
// these bytes through the Steward (the e2e plan is item 8 of example-peers.txt).
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { readJson, readText, siteDir } from "./harness.mjs";

const repo = join(siteDir, "..", "..");
const examples = join(repo, "sites", "examples");
const fixture = readJson("test/fixtures/example-peers.json");
const manifest = JSON.parse(readFileSync(join(examples, "MANIFEST.json"), "utf8"));
const pin = JSON.parse(readFileSync(join(repo, "tools", "runtime-integrity.json"), "utf8")).commit;
const sha = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");
const siteManifest = (peer) => JSON.parse(readFileSync(join(examples, peer.dir, "agent-manifest.json"), "utf8"));
const LOOPBACK = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

test("the fixture names exactly the example sites we hold, and each publishes the network named", () => {
  const held = readdirSync(examples, { withFileTypes: true }).filter((e) => e.isDirectory() && e.name.endsWith("_agentified")).map((e) => e.name);
  assert.deepEqual(fixture.peers.map((peer) => peer.dir).sort(), held.sort());
  for (const peer of fixture.peers) {
    const entry = siteManifest(peer).networks.find((network) => network.name === peer.network);
    assert.ok(entry, `${peer.id} publishes ${peer.network}`);
    assert.ok(existsSync(join(examples, peer.dir, entry.hocon)), `${peer.id}: the network file ${entry.hocon} is there`);
  }
});

test("same SHA: the fixture, the examples' manifest and the runtime pin name one commit, and a peer run fetches only recorded bytes", () => {
  assert.match(pin, /^[0-9a-f]{40}$/);
  assert.equal(fixture.commit, pin);
  assert.equal(manifest.commit, pin);
  for (const peer of fixture.peers) {
    const entry = siteManifest(peer).networks.find((network) => network.name === peer.network);
    // What the runtime fetches from a peer: its manifest, its network file, and (for an action) the bridge page and module.
    const fetched = ["agent-manifest.json", entry.hocon.replace(/^\.\//, ""), "bridge/action-bridge.html", "bridge/bridge-actions.js"];
    for (const file of fetched) {
      const recorded = manifest.files[`${peer.dir}/${file}`];
      assert.ok(recorded, `${peer.dir}/${file} is in MANIFEST.json`);
      assert.equal(sha(join(examples, peer.dir, file)), recorded, `${peer.dir}/${file} is the spec's copy`);
    }
  }
});

test("the examples stay out of the production wiring until their Pages projects exist", () => {
  const production = readJson("data/peers.json").peers.map((peer) => peer.id).sort();
  assert.deepEqual(production, ["hotel", "listing", "taxi"]);
  const wiring = [
    readText("data/peers.json"), readText("agent-manifest.json"), readText("steward.hocon"), readText("_headers"),
    ...readdirSync(join(repo, "deploy", "pages")).map((name) => readFileSync(join(repo, "deploy", "pages", name), "utf8")),
  ].join("\n");
  for (const peer of fixture.peers) {
    assert.ok(!wiring.includes(peer.origin), `${peer.origin} is in the production wiring`);
    assert.ok(!wiring.includes(peer.network), `${peer.network} is in the production wiring`);
  }
});

test("an unmodified example shares its page actions only with loopback callers and calls only loopback peers, so as our peer it answers in words and is 2 deep", () => {
  for (const peer of fixture.peers) {
    const source = readFileSync(join(examples, peer.dir, "bridge", "bridge-actions.js"), "utf8");
    const callers = [...(source.match(/static CALLERS = \[([^\]]*)\]/)?.[1] ?? "").matchAll(/"([^"]+)"/g)].map((match) => match[1]);
    assert.ok(callers.length > 0, `${peer.id} lists its callers`);
    for (const origin of callers) assert.match(origin, LOOPBACK, `${peer.id} shares actions with ${origin}`);
    for (const origin of siteManifest(peer).allowed_peers) assert.match(origin, LOOPBACK, `${peer.id} may call ${origin}`);
  }
});
