// Checks the files around the actions: the generated network and discovery files are current,
// every action's result passes the runtime's own output check, the page mounts the assistant without
// inline code or third-party origins, and the manifest lets the Steward call this network as a peer.
// Site-side wiring only: the runtime is not read here beyond the chat input ids.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { DETAILS, RIDE, approve, call, gate, readJson, readText, registry, resetTab, storedState } from "./site_harness.mjs";

const siteDir = fileURLToPath(new URL("../", import.meta.url));
const pages = readdirSync(siteDir).filter((file) => file.endsWith(".html"));
const sourceFiles = ["js", "backend", "src"].flatMap((dir) => readdirSync(join(siteDir, dir)).map((file) => `${dir}/${file}`)).concat("site-actions.js", "bridge/bridge-actions.js");

// The pinned skill clone (agentic-web 59efd72). CI sets AGENTIC_WEB_CLONE; locally it sits in .cache or scratchpad.
const clone = [process.env.AGENTIC_WEB_CLONE, join(siteDir, "../../.cache/agentic-web"), join(siteDir, "../../scratchpad/research/upstream")]
  .filter(Boolean)
  .find((dir) => existsSync(join(dir, "skills/agentify-website/scripts/build_network.mjs")));

test("the generated network and discovery files match the HOCON and manifest (build_network.mjs --check)", {
  skip: !clone && "the pinned agentic-web clone is not here: set AGENTIC_WEB_CLONE",
}, () => {
  const build = join(clone, "skills/agentify-website/scripts/build_network.mjs");
  const out = execFileSync(process.execPath, [build, "harbour_taxis.hocon", "--manifest", "agent-manifest.json", "--check"], { cwd: siteDir, encoding: "utf8" });
  assert.match(out, /up to date/);
  assert.doesNotMatch(out, /wrote these files|differ|stale/i);
});

test("every action answers the runtime's output check, with no null and no passenger details", async () => {
  const actions = await registry();
  await resetTab();
  gate.askWrite = approve;
  const results = {};
  const run = async (name, args, label = name, sly) => {
    const receipt = await call(actions, name, args, approve, sly);
    assert.equal(receipt.status, "succeeded", `${label}: ${JSON.stringify(receipt)}`);
    results[label] = receipt.result;
    return receipt.result;
  };
  const info = await run("get_service_info", {});
  assert.deepEqual([info.today, info.bookableTo], ["2026-12-21", "2027-02-19"]);
  const quote = await run("get_ride_quote", RIDE);
  assert.equal(quote.total, quote.baseFare + quote.distanceFare);
  const accessible = await run("get_ride_quote", { ...RIDE, stepFree: true }, "accessible quote");
  assert.equal(accessible.total, quote.total);
  assert.deepEqual(await run("book_ride", { quoteId: quote.quoteId, ...RIDE }, "book_ride", DETAILS), { bookingId: "HT-3150", total: 546, status: "confirmed" });
  const found = await run("get_booking", { quoteId: quote.quoteId });
  assert.equal(found.found, true);
  assert.equal(found.canCancel, true);
  assert.equal((await run("get_booking", { bookingId: "HT-9999" }, "get_booking unknown")).found, false);
  assert.deepEqual(await run("cancel_booking", { bookingId: "HT-3150" }), { bookingId: "HT-3150", status: "cancelled" });
  // A cancelled ride can be booked again, with a new reference.
  assert.deepEqual(await run("book_ride", { quoteId: quote.quoteId, ...RIDE }, "book again", DETAILS), { bookingId: "HT-3151", total: 546, status: "confirmed" });
  // A quote that is already booked is a refusal the agent can relay, not a crash.
  const used = await run("book_ride", { quoteId: quote.quoteId, ...RIDE }, "book a third time", DETAILS);
  assert.equal(used.code, "QUOTE_USED");
  const text = JSON.stringify(results) + storedState();
  assert.ok(!text.includes("null"), "a null reached a result: the runtime schema cannot express it");
  for (const secret of ["Asha", "Verma", "98765"]) assert.ok(!text.includes(secret), `${secret}: passenger details reached a result or the stored state`);
});

test("the home page mounts the assistant with the runtime's chat input reachable, and no other page does", () => {
  const home = readText("index.html");
  assert.match(home, /<section id="assistant"[^>]*aria-labelledby="assistant-heading"/);
  assert.match(home, /<div id="agent-app"/);
  assert.match(home, /<script type="module" src="js\/assistant\.js"><\/script>/);
  assert.match(home, /<link rel="stylesheet" href="css\/assistant\.css">/);
  assert.match(home, /data-ns-slot="settings"/, "the runtime's key settings have no place on the home page");
  // The runtime builds the chat input and send button inside #agent-app: the ids the site checker drives.
  const ui = readText("runtime/ui.js");
  assert.ok(ui.includes("ns-input") && ui.includes("ns-send"), "the runtime no longer builds #ns-input and #ns-send");
  for (const page of pages.filter((file) => file !== "index.html")) {
    assert.ok(!readText(page).includes("assistant.js"), `${page} loads the assistant`);
    assert.ok(readText(page).includes('href="index.html#assistant"'), `${page} has no link to the assistant`);
  }
});

test("the manifest: two agents behind one front man, reads and writes listed once, closed peer policy, BYOK per D-104/D-105", () => {
  const manifest = readJson("agent-manifest.json");
  assert.equal(manifest.networks.length, 1);
  assert.equal(manifest.networks[0].name, "harbour_taxis");
  assert.equal(manifest.networks[0].front_man, "taxi_dispatcher");
  assert.equal(manifest.actions.module, "./site-actions.js");
  assert.deepEqual(manifest.actions.agentTools, ["get_service_info", "get_ride_quote", "get_booking", "book_ride", "cancel_booking"]);
  assert.ok(existsSync(join(siteDir, "site-actions.js")) && existsSync(join(siteDir, manifest.actions.bridge)));
  // The Steward calls this network after the visitor approves; the caller's own manifest names the peer.
  // This site calls no one, so its own list stays empty and its policy closed.
  assert.deepEqual(manifest.allowed_peers, []);
  assert.equal(manifest.peer_policy.mode, "closed");
  assert.equal(manifest.llm_router.byok_router, "https://api.otari.ai/api/v1");
  assert.equal(manifest.llm_router.base_url, "/llm/v1");
  assert.equal(manifest.llm_router.publisher_funded, true);
  assert.equal(manifest.deployment.direct_byok, true);
  assert.equal(manifest.linking.exports[0].url, "harbour_taxis");
});

test("the discovery files name this network, and the manifest points at the actions module and the bridge", () => {
  assert.deepEqual(readJson("links.json"), { version: 1, networks: { harbour_taxis: {} } });
  const bridge = readJson("bridge/agent-manifest.json");
  assert.equal(bridge.networks[0].name, "harbour_taxis");
  assert.equal(bridge.actions.module, "./bridge-actions.js");
  assert.ok(existsSync(join(siteDir, "bridge", bridge.actions.module)));
  assert.equal(readJson(".well-known/nsdeploy.json").exports[0].network, "harbour_taxis");
});

test("site code builds the page with DOM calls only, loads nothing from another origin and logs nothing", () => {
  for (const file of sourceFiles) {
    const code = readText(file);
    assert.doesNotMatch(code, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function/, `${file} builds markup from strings`);
    // The bridge names the callers it shares with, as exact origins (bridge.test.mjs checks them).
    if (file !== "bridge/bridge-actions.js") assert.doesNotMatch(code, /https?:\/\//, `${file} names another origin`);
    // src/render.js is the Node page generator and reports the files it wrote.
    if (file !== "src/render.js") assert.doesNotMatch(code, /console\.log|localStorage\.setItem\(.*passenger/i, `${file} logs or stores passenger details`);
  }
});

test("source files stay within the size limits (CLAUDE 4.4: 300 soft, 450 hard)", () => {
  // Files only, test/built/ included (its tests need the build output and run after sites:build).
  const mine = readdirSync(join(siteDir, "test"), { recursive: true })
    .map((name) => String(name).replaceAll("\\", "/"))
    .filter((name) => statSync(join(siteDir, "test", name)).isFile() && !/^(stub_|scripted_model)/.test(name.split("/").at(-1)));
  for (const file of sourceFiles.concat(mine.map((name) => `test/${name}`))) {
    const lines = readText(file).split("\n").length;
    assert.ok(lines <= (file.startsWith("test/") ? 450 : 300), `${file} has ${lines} lines`);
  }
});

test("every page links the SVG favicon, so no page asks for /favicon.ico and logs a 404", () => {
  const icon = readText("favicon.svg");
  assert.match(icon, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.doesNotMatch(icon, /<script|<image|<foreignObject|href=|on\w+=/i, "the favicon loads or runs something");
  for (const page of pages) assert.match(readText(page), /<link rel="icon" href="favicon\.svg" type="image\/svg\+xml">/, `${page} has no favicon link`);
});
