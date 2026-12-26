// Checks the files around the actions: the generated network and discovery files are current,
// every action's result passes the runtime's own output check, and the page mounts the assistant
// without inline code or third-party origins. Site-side wiring only: the runtime is not read here.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { STAY, approve, call, clock, gate, holdsAndBookings, readJson, readText, registry, resetTab } from "./site_harness.mjs";

const siteDir = fileURLToPath(new URL("../", import.meta.url));
const pages = readdirSync(siteDir).filter((file) => file.endsWith(".html"));
const sourceFiles = ["js", "backend", "src"].flatMap((dir) => readdirSync(join(siteDir, dir)).map((file) => `${dir}/${file}`)).concat("site-actions.js", "bridge/bridge-actions.js");

// The pinned skill clone (agentic-web 59efd72). CI sets AGENTIC_WEB_CLONE; locally it sits in scratchpad.
const clone = process.env.AGENTIC_WEB_CLONE ?? join(siteDir, "../../scratchpad/research/upstream");
const build = join(clone, "skills/agentify-website/scripts/build_network.mjs");

test("the generated network and discovery files match the HOCON and manifest (build_network.mjs --check)", {
  skip: !existsSync(build) && "the pinned agentic-web clone is not here: set AGENTIC_WEB_CLONE",
}, () => {
  const out = execFileSync(process.execPath, [build, "seabreeze_hotel.hocon", "--manifest", "agent-manifest.json", "--check"], { cwd: siteDir, encoding: "utf8" });
  assert.match(out, /up to date/);
  assert.doesNotMatch(out, /wrote these files|differ|stale/i);
});

test("every action answers the runtime's output check, with no null and no guest details", async () => {
  const actions = await registry();
  await resetTab();
  gate.askWrite = approve;
  const sly = { guestName: "Asha Verma", guestEmail: "asha@example.com" };
  const results = {};
  const run = async (name, args, label = name) => {
    const receipt = await call(actions, name, args, approve, name === "book_room" ? sly : undefined);
    assert.equal(receipt.status, "succeeded", `${label}: ${JSON.stringify(receipt)}`);
    results[label] = receipt.result;
    return receipt.result;
  };
  // The single budget room does not take two guests.
  assert.equal((await run("search_rooms", { checkIn: STAY.checkIn, nights: 2, guests: 2 })).count, 3);
  for (const room of ["garden", "seaview", "harbour", "budget"]) await run("get_room_details", { room }, `room ${room}`);
  const policies = await run("get_policies", {});
  assert.equal(policies.taxesIncluded, true);
  // D-44: the model has no clock, so the policies carry today and the bookable window in hotel time.
  assert.deepEqual([policies.today, policies.bookableFrom, policies.bookableTo], ["2026-12-21", "2026-12-22", "2027-06-19"]);
  const hold = await run("hold_room", STAY);
  clock.now += 5 * 60_000;
  const extended = await run("extend_hold", { holdId: hold.holdId });
  assert.equal(Date.parse(extended.expiresAt), clock.now + 10 * 60_000);
  assert.deepEqual(await run("find_booking", { holdId: hold.holdId }), { found: false });
  assert.deepEqual(await run("book_room", { holdId: hold.holdId, ...STAY }), { bookingId: "SB-4821", total: 9000, status: "confirmed" });
  const second = await run("hold_room", { ...STAY, room: "budget", guests: 1 }, "second hold");
  assert.deepEqual(await run("release_hold", { holdId: second.holdId }), { ok: true });
  // A second booking of a used hold is a refusal the agent can relay, not a crash.
  const again = await run("book_room", { holdId: hold.holdId, ...STAY }, "book again");
  assert.equal(again.code, "HOLD_USED");
  const text = JSON.stringify(results) + holdsAndBookings();
  assert.ok(!text.includes("null"), "a null reached a result: the runtime schema cannot express it");
  assert.ok(!text.includes(sly.guestName) && !text.includes(sly.guestEmail), "guest details reached a result or the stored state");
});

test("the home page mounts the assistant with the runtime's chat input reachable, and no other page does", () => {
  const home = readText("index.html");
  assert.match(home, /<section id="assistant"[^>]*aria-labelledby="assistant-heading"/);
  assert.match(home, /<div id="agent-app"/);
  assert.match(home, /<script type="module" src="js\/assistant\.js"><\/script>/);
  assert.match(home, /<link rel="stylesheet" href="css\/assistant\.css">/);
  // The runtime builds the chat input and send button inside #agent-app: the ids the site checker drives.
  const ui = readText("runtime/ui.js");
  assert.ok(ui.includes("ns-input") && ui.includes("ns-send"), "the runtime no longer builds #ns-input and #ns-send");
  for (const page of pages.filter((file) => file !== "index.html")) {
    assert.ok(!readText(page).includes("assistant.js"), `${page} loads the assistant`);
    assert.ok(readText(page).includes('href="index.html#assistant"'), `${page} has no link to the assistant`);
  }
});

test("the discovery files name this network, share no actions, and the manifest points at the actions module", () => {
  const manifest = readJson("agent-manifest.json");
  assert.equal(manifest.actions.module, "./site-actions.js");
  assert.ok(existsSync(join(siteDir, "site-actions.js")) && existsSync(join(siteDir, manifest.actions.bridge)));
  assert.deepEqual(readJson("links.json"), { version: 1, networks: { seabreeze_hotel: {} } });
  const bridge = readJson("bridge/agent-manifest.json");
  assert.equal(bridge.networks[0].name, "seabreeze_hotel");
  // The bridge shares three reads with listed callers (test/bridge.test.mjs).
  assert.equal(bridge.actions.module, "./bridge-actions.js");
  assert.ok(existsSync(join(siteDir, "bridge", bridge.actions.module)));
  assert.equal(readJson(".well-known/nsdeploy.json").exports[0].network, "seabreeze_hotel");
});

test("site code builds the page with DOM calls only, loads nothing from another origin and logs nothing", () => {
  for (const file of sourceFiles) {
    const code = readText(file);
    assert.doesNotMatch(code, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function/, `${file} builds markup from strings`);
    // The bridge names the callers it shares with, as exact origins (bridge.test.mjs checks them).
    if (file !== "bridge/bridge-actions.js") assert.doesNotMatch(code, /https?:\/\//, `${file} names another origin`);
    // src/render.js is the Node page generator and reports the files it wrote.
    if (file !== "src/render.js") assert.doesNotMatch(code, /console\.log|localStorage\.setItem\(.*guest/i, `${file} logs or stores guest details`);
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

test("the front agent is told it has no clock and gets dates from rates_desk, which reads get_policies (D-44, D-106)", () => {
  const manifest = readJson("agent-manifest.json");
  // D-158: the model's tools are the five reads. Hold, extend, release and book are not agent tools.
  assert.deepEqual([...manifest.actions.agentTools].sort(), ["find_booking", "get_policies", "get_room_details", "quote_stay", "search_rooms"]);
  assert.ok(manifest.actions.agentTools.includes("get_policies"));
  const network = JSON.stringify(readJson("seabreeze_hotel.network.json"));
  assert.match(network, /You have no clock: ask rates_desk for today's date and the bookable dates/);
  assert.match(network, /website_get_policies gives times, whether tax is included, today's date and the first and last check-in dates/);
});

test("BYOK (D-104, D-105): the manifest names hosted Otari as the key router and keeps the site's own router as default", () => {
  const manifest = readJson("agent-manifest.json");
  assert.equal(manifest.llm_router.byok_router, "https://api.otari.ai/api/v1");
  assert.equal(manifest.llm_router.base_url, "/llm/v1");
  assert.equal(manifest.llm_router.publisher_funded, true);
  assert.equal(manifest.deployment.direct_byok, true);
  assert.match(readText("index.html"), /data-ns-slot="settings"/, "the runtime's key settings have no place on the home page");
});

test("the flow titles the flow file names exist in the copy table and match the page headings", () => {
  const copy = readJson("copy/en.json");
  for (const key of ["flow.book.title", "flow.hold.title", "flow.details.title"]) {
    assert.equal(typeof copy[key]?.text, "string", `${key} is missing`);
    assert.equal(copy[key].params, undefined, `${key} takes no placeholder`);
  }
  // The details screen is the Your details page: one heading, one wording.
  assert.equal(copy["flow.details.title"].text, copy["book.title"].text);
});

test("every page links the SVG favicon, so no page asks for /favicon.ico and logs a 404", () => {
  const icon = readText("favicon.svg");
  assert.match(icon, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.doesNotMatch(icon, /<script|<image|<foreignObject|href=|on\w+=/i, "the favicon loads or runs something");
  for (const page of pages) assert.match(readText(page), /<link rel="icon" href="favicon\.svg" type="image\/svg\+xml">/, `${page} has no favicon link`);
});
